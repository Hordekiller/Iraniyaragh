import type { InventoryCostCoverage } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export type CostCoverageScope = { warehouseId: string; variantId?: string };
const ID = /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u;
const integer = (v: unknown, min = 0): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= 2147483647;
const amount = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]{0,18})(?![\s\S])/u.test(v) && BigInt(v) <= 9223372036854775807n;
const validId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

export async function costCoverage(scope: CostCoverageScope, signal: AbortSignal, afterBalanceId?: string): Promise<InventoryCostCoverage> {
  const query = new URLSearchParams({ warehouseId: scope.warehouseId, ...(scope.variantId ? { variantId: scope.variantId } : {}),
    ...(afterBalanceId ? { afterBalanceId } : {}) });
  const { data } = await apiFetch<InventoryCostCoverage>(`/settings/admin/inventory-cost-policy/coverage?${query}`, {
    method: 'GET', token: getAccessToken(), signal,
  });
  const invalid = () => new Error('Unverified cost coverage');
  if (!data || data.valuationEnabled !== false || data.currency !== 'IRR' || !data.scope ||
      data.scope.warehouseId !== scope.warehouseId || data.scope.variantId !== (scope.variantId ?? null) ||
      typeof data.snapshotAt !== 'string' || !Number.isFinite(Date.parse(data.snapshotAt)) ||
      !Array.isArray(data.items) || data.items.length > 5 || !integer(data.evidenceRequiredPageCount) ||
      (data.nextAfterBalanceId !== null && (!validId(data.nextAfterBalanceId) || data.items.length !== 5 ||
        data.nextAfterBalanceId !== data.items.at(-1)?.balanceId))) throw invalid();

  const seen = new Set<string>();
  let unknown = 0, posted: bigint | null = null, preview: bigint | null = null;
  for (const item of data.items) {
    if (!item || !validId(item.balanceId) || !validId(item.locationId) || !validId(item.variantId) ||
        seen.has(item.balanceId) || item.balanceId === afterBalanceId || (scope.variantId && item.variantId !== scope.variantId) ||
        ![item.locationCode,item.sku,item.productName,item.inventoryUnit].every(value => typeof value === 'string') ||
        !integer(item.onHand) || !integer(item.knownQuantity) || !integer(item.unvaluedQuantity) ||
        item.knownQuantity + item.unvaluedQuantity !== item.onHand) throw invalid();
    seen.add(item.balanceId);
    if (item.status === 'EVIDENCE_REQUIRED') {
      if (item.knownQuantity !== 0 || item.remainingIrr !== null || item.method !== null ||
          item.policyVersion !== null || typeof item.reason !== 'string') throw invalid();
      unknown++;
    } else {
      if (!['POSTED_CURRENT','VERIFIED_PREVIEW'].includes(item.status) || item.unvaluedQuantity !== 0 ||
          !amount(item.remainingIrr) || !integer(item.policyVersion, 1) ||
          !['FIFO','MOVING_WEIGHTED_AVERAGE'].includes(item.method ?? '') || item.reason !== null ||
          (item.onHand === 0 && item.remainingIrr !== '0')) throw invalid();
      if (item.status === 'POSTED_CURRENT') posted = (posted ?? 0n) + BigInt(item.remainingIrr);
      else preview = (preview ?? 0n) + BigInt(item.remainingIrr);
    }
  }
  if (data.evidenceRequiredPageCount !== unknown || data.postedPageSubtotalIrr !== (posted?.toString() ?? null) ||
      data.previewPageSubtotalIrr !== (preview?.toString() ?? null)) throw invalid();
  return data;
}
