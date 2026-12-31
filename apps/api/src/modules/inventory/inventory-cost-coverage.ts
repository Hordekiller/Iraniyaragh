import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { InventoryCostCoverage, InventoryCostCoverageItem } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { hasReceiptEvidencePermissions } from './receipt-cost-evidence-page';
import { costPosting } from './inventory-cost-posting';

const ID = /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u;
const PAGE_SIZE = 5;
export type CoverageQuery = Record<string, unknown>;

export function costCoverageQuery(principal: AuthPrincipalContext, query: CoverageQuery) {
  if (!hasReceiptEvidencePermissions(principal) || !principal.permissions.has('settings.manage')) throw new ForbiddenException();
  const invalid = () => new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A bounded inventory cost coverage scope is required.' });
  if (!query || Object.keys(query).some(key => !['warehouseId', 'variantId', 'afterBalanceId'].includes(key))) throw invalid();
  const { warehouseId, variantId, afterBalanceId } = query;
  if (typeof warehouseId !== 'string' || !ID.test(warehouseId) ||
      (variantId !== undefined && (typeof variantId !== 'string' || !ID.test(variantId))) ||
      (afterBalanceId !== undefined && (typeof afterBalanceId !== 'string' || !ID.test(afterBalanceId)))) throw invalid();
  return { scope: { warehouseId, variantId: variantId ?? null }, afterBalanceId };
}

type Row = { id: string; warehouseId: string; locationId: string; variantId: string; onHand: number;
  location: { code: string }; variant: { sku: string; inventoryUnit: string; product: { name: string } } };
type Preview = Awaited<ReturnType<typeof costPosting>>;

/** Only whole scopes with independently reconciled source/balance evidence contribute
 * to a known subtotal. A stale posting, unknown opening/lot, or unsupported move
 * contributes no amount; do not infer attribution from a catalog cost or a page.
 */
export function projectCoverage(row: Row, preview: Preview): InventoryCostCoverageItem {
  const base = { balanceId: row.id, locationId: row.locationId, locationCode: row.location.code,
    variantId: row.variantId, sku: row.variant.sku, productName: row.variant.product.name,
    inventoryUnit: row.variant.inventoryUnit, onHand: row.onHand };
  const unknown = (reason: string): InventoryCostCoverageItem => ({
    ...base, status: 'EVIDENCE_REQUIRED', knownQuantity: 0, unvaluedQuantity: row.onHand,
    remainingIrr: null, method: null, policyVersion: null, reason,
  });
  // costPosting's CURRENT path verifies source digest, audits and balance first.
  // A previous posting returned for another blocker is not a current valuation.
  if (preview.state === 'BLOCKED' && 'reason' in preview && preview.reason === 'CURRENT' &&
      preview.posted?.quantity === row.onHand) {
    return { ...base, status: 'POSTED_CURRENT', knownQuantity: row.onHand, unvaluedQuantity: 0,
      remainingIrr: preview.posted.remainingIrr, method: preview.posted.method, policyVersion: preview.posted.version, reason: null };
  }
  if ((preview.state === 'READY' || preview.state === 'DISABLED') && 'remainingIrr' in preview &&
      typeof preview.remainingIrr === 'string' && (preview.method === 'FIFO' || preview.method === 'MOVING_WEIGHTED_AVERAGE') &&
      typeof preview.version === 'number') {
    return { ...base, status: 'VERIFIED_PREVIEW', knownQuantity: row.onHand, unvaluedQuantity: 0,
      remainingIrr: preview.remainingIrr, method: preview.method, policyVersion: preview.version, reason: null };
  }
  return unknown('reason' in preview && typeof preview.reason === 'string' ? preview.reason : 'PREVIEW_UNAVAILABLE');
}

/** Call only inside a single read snapshot after costCoverageQuery's staff RBAC checks.
 * Each scope reuses the existing protected receipt/consumption/balance verifier.
 * No approval, historical-opening attestation, or financial write is possible here.
 */
export async function readCostCoverage(tx: Prisma.TransactionClient, query: ReturnType<typeof costCoverageQuery>,
  actorId: string, requestId: string, audit: AuditLogService): Promise<InventoryCostCoverage> {
  const { scope, afterBalanceId } = query;
  const snapshotAt = new Date().toISOString();
  const rows = await tx.inventoryBalance.findMany({ where: { warehouseId: scope.warehouseId,
    ...(scope.variantId ? { variantId: scope.variantId } : {}), ...(afterBalanceId ? { id: { gt: afterBalanceId } } : {}) },
    orderBy: { id: 'asc' }, take: PAGE_SIZE + 1,
    select: { id: true, warehouseId: true, variantId: true, locationId: true, onHand: true,
      location: { select: { code: true } }, variant: { select: { sku: true, inventoryUnit: true, product: { select: { name: true } } } } },
  });
  const items: InventoryCostCoverageItem[] = [];
  for (const row of rows.slice(0, PAGE_SIZE)) {
    const preview = await costPosting(tx, { warehouseId: row.warehouseId, locationId: row.locationId, variantId: row.variantId },
      actorId, requestId, audit);
    items.push(projectCoverage(row, preview));
  }
  const subtotal = (status: InventoryCostCoverageItem['status']) => {
    const amounts = items.filter(item => item.status === status).map(item => item.remainingIrr);
    return amounts.length ? amounts.reduce((sum, value) => sum + BigInt(value!), 0n).toString() : null;
  };
  return { scope, valuationEnabled: false, currency: 'IRR', snapshotAt,
    postedPageSubtotalIrr: subtotal('POSTED_CURRENT'), previewPageSubtotalIrr: subtotal('VERIFIED_PREVIEW'),
    evidenceRequiredPageCount: items.filter(item => item.status === 'EVIDENCE_REQUIRED').length,
    items, nextAfterBalanceId: rows.length > PAGE_SIZE ? items[PAGE_SIZE - 1].balanceId : null };
}
