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
    select: movementFields,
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

export const movementFields = {
      id: true, type: true, createdAt: true, warehouseId: true, locationId: true, variantId: true,
      quantity: true, beforeOnHand: true, afterOnHand: true, referenceType: true, referenceId: true,
      purchaseReceiptLine: {
        select: {
          id: true, receiptId: true, purchaseOrderItemId: true, locationId: true, quantity: true, movementId: true,
          location: { select: { warehouseId: true } },
          receipt: { select: { id: true, purchaseOrderId: true, warehouseId: true, externalReference: true, receivedAt: true } },
          purchaseOrderItem: {
            select: {
              id: true, purchaseOrderId: true, variantId: true, orderedQty: true, receivedQty: true, unitCost: true,
              purchaseOrder: { select: { id: true, warehouseId: true, status: true } },
            },
          },
        },
      },
    } as const;

// Independent of the selected page and date range. Never infer a zero opening,
// a sale's cost basis or proof of completeness from the earliest retained row.
export async function currentCostBlockers(tx: Prisma.TransactionClient, query: ReceiptEvidencePageQuery) {
  const blockers = new Set<import('@iranyaragh/contracts').CostBlocker>(['POSTING_CONTROLS_REQUIRED']);
  const policy = await tx.inventoryCostPolicyRevision.findFirst({ orderBy: { version: 'desc' }, select: { method: true } });
  if (!policy?.method) blockers.add('METHOD_REQUIRED');
  const { warehouseId, variantId, locationId } = query;
  if (!locationId) return [...blockers.add('LOCATION_REQUIRED')];
  const scope = { warehouseId, variantId, locationId };
  const balance = await tx.inventoryBalance.findUnique({
    where: { warehouseId_locationId_variantId: scope }, select: { onHand: true },
  });
  if (!balance) blockers.add('BALANCE_REQUIRED');
  const movements = await tx.inventoryMovement.findMany({
    where: scope, select: movementFields, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1001,
  });
  if (movements.length > 1000) return [...blockers.add('HISTORY_LIMIT')];
  if (!movements.length || movements[0].beforeOnHand !== 0) blockers.add('OPENING_REQUIRED');
  let previous: number | undefined;
  let previousPhysicalTime: number | undefined;
  for (const row of movements) {
    const physical = row.type !== 'RESERVATION' && row.type !== 'RELEASE';
    if ((previous !== undefined && row.beforeOnHand !== previous) ||
        row.afterOnHand - row.beforeOnHand !== (physical ? row.quantity : 0)) blockers.add('QUANTITY_MISMATCH');
    previous = row.afterOnHand;
    if (!physical) continue;
    if (previousPhysicalTime === row.createdAt.getTime()) blockers.add('ORDER_AMBIGUOUS');
    previousPhysicalTime = row.createdAt.getTime();
    if (row.type === 'SALE') blockers.add('SALE_COST_REQUIRED');
    else if (row.type !== 'RECEIPT') blockers.add('ATTRIBUTION_REQUIRED');
    else if (classifyReceiptCostEvidence(row).status === 'EVIDENCE_REQUIRED') blockers.add('RECEIPT_REQUIRED');
  }
  if (balance && previous !== undefined && previous !== balance.onHand) blockers.add('QUANTITY_MISMATCH');
  return [...blockers];
}
