import type { ReceiptEvidencePage } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { classifyReceiptCostEvidence } from './receipt-cost-evidence';

const MAX_PAGE = 100;
const MAX_OFFSET = 50_000;
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u;

export type ReceiptEvidencePageQuery = {
  warehouseId: string;
  variantId: string;
  locationId?: string;
  from: Date;
  toExclusive: Date;
  limit: number;
  offset: number;
};

export function hasReceiptEvidencePermissions(principal: Pick<AuthPrincipalContext, 'authenticationLevel' | 'permissions'>): boolean {
  return principal.authenticationLevel === 'STAFF_MFA' &&
    ['reports.read', 'inventory.read', 'pricing.read'].every(key => principal.permissions.has(key));
}
export function isValidReceiptEvidencePageQuery(query: ReceiptEvidencePageQuery): boolean {
  const from = query.from instanceof Date ? query.from.getTime() : NaN;
  const to = query.toExclusive instanceof Date ? query.toExclusive.getTime() : NaN;
  return typeof query.warehouseId === 'string' && ID_PATTERN.test(query.warehouseId) &&
    typeof query.variantId === 'string' && ID_PATTERN.test(query.variantId) &&
    (query.locationId === undefined || (typeof query.locationId === 'string' && ID_PATTERN.test(query.locationId))) &&
    Number.isFinite(from) && Number.isFinite(to) && from < to && to - from <= MAX_RANGE_MS &&
    Number.isSafeInteger(query.limit) && query.limit >= 1 && query.limit <= MAX_PAGE &&
    Number.isSafeInteger(query.offset) && query.offset >= 0 && query.offset <= MAX_OFFSET;
}

/** This is a provenance projection, not a valuation endpoint. The caller must use an authenticated
 * current staff principal and an isolated read snapshot. No monetary
 * amounts, customer data, comments or supplier details leave the projection.
 * A page covers movement provenance only, never remaining stock valuation.
 */
export async function readReceiptEvidencePage(
  tx: Pick<Prisma.TransactionClient, 'inventoryMovement'>,
  principal: Pick<AuthPrincipalContext, 'authenticationLevel' | 'permissions'>,
  query: ReceiptEvidencePageQuery,
): Promise<ReceiptEvidencePage> {
  if (!hasReceiptEvidencePermissions(principal)) {
    throw new Error('Receipt cost evidence requires current staff report, inventory and pricing permissions.');
  }
  if (!isValidReceiptEvidencePageQuery(query)) {
    throw new Error('A valid bounded receipt evidence scope is required.');
  }
  const rows = await tx.inventoryMovement.findMany({
    where: {
      warehouseId: query.warehouseId,
      variantId: query.variantId,
      ...(query.locationId !== undefined ? { locationId: query.locationId } : {}),
      createdAt: { gte: query.from, lt: query.toExclusive },
    },
    select: {
      id: true, type: true, createdAt: true, warehouseId: true, locationId: true, variantId: true,
      quantity: true, beforeOnHand: true, afterOnHand: true, referenceType: true, referenceId: true,
      purchaseReceiptLine: {
        select: {
          id: true, receiptId: true, purchaseOrderItemId: true, locationId: true, quantity: true, movementId: true,
          location: { select: { warehouseId: true } },
          receipt: { select: { id: true, purchaseOrderId: true, warehouseId: true } },
          purchaseOrderItem: {
            select: {
              id: true, purchaseOrderId: true, variantId: true, orderedQty: true, receivedQty: true, unitCost: true,
              purchaseOrder: { select: { id: true, warehouseId: true, status: true } },
            },
          },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    skip: query.offset,
    take: query.limit + 1,
  });
  const items: ReceiptEvidencePage['items'] = rows.slice(0, query.limit).map(row => {
    const evidence = classifyReceiptCostEvidence(row);
    return {
      movementId: row.id,
      movementType: row.type,
      createdAt: row.createdAt.toISOString(),
      status: evidence.status,
      reason: evidence.status === 'EVIDENCE_REQUIRED' ? evidence.reason : null,
    };
  });
  const recordedPageCount = items.filter(item => item.status === 'PURCHASE_RECEIPT_COST_RECORDED').length;
  return {
    valuationEnabled: false as const,
    source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE' as const,
    scope: {
      warehouseId: query.warehouseId, variantId: query.variantId, locationId: query.locationId ?? null,
      from: query.from.toISOString(), toExclusive: query.toExclusive.toISOString(),
    },
    offset: query.offset,
    limit: query.limit,
    hasMore: rows.length > query.limit,
    // Counts apply only to this returned page, not the full range or balance.
    recordedPageCount,
    evidenceRequiredPageCount: items.length - recordedPageCount,
    items,
  };
}
