import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export const SHIPPING_OBSERVATION_READ = 'shipping.costs.observe.read';
const countKeys = ['cohortOrderCount', 'unmeasuredOrders', 'measuredWithoutCurrentAttestation', 'attestedOrders',
  'latestObservedOrders', 'currentDocumentObservedOrders', 'historicalOrSupersededObservedOrders'] as const;
const amountKeys = ['observedEstimatedShippingRial', 'observedShippingDiscountRial', 'observedCustomerCollectedShippingRial',
  'observedActualShippingCostRial', 'observedGrossVarianceRial', 'observedMerchantFundingBeforeSettlementRial',
  'observedCustomerCollectedOverActualCostRial'] as const;
type CountKey = typeof countKeys[number];
type AmountKey = typeof amountKeys[number];
export type ShippingObservationReport = {
  from: string; toExclusive: string; gatewayEnvironment: 'sandbox' | 'live';
  cohort: 'PAID_PREPARED_ORDER_CREATION_UTC'; amountBasis: 'LATEST_HISTORICAL_OBSERVATION_PER_ORDER';
  providerVerified: false; financialAdjustmentAuthorized: false;
  counts: Record<CountKey | AmountKey, string>;
};
export type ShippingObservationRange = { from: string; toExclusive: string };

export function validateShippingObservationRange({ from, toExclusive }: ShippingObservationRange): ShippingObservationRange {
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error('بازه تاریخ معتبر نیست.');
    const date = new Date(value + 'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('بازه تاریخ معتبر نیست.');
    return date.getTime();
  };
  const span = parse(toExclusive) - parse(from);
  if (span <= 0 || span > 31 * 86400000) throw new Error('بازه باید بین یک تا ۳۱ روز باشد.');
  return { from, toExclusive };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('پاسخ مستندات هزینه حمل معتبر نیست.');
  return value as Record<string, unknown>;
}
const invalid = () => new Error('پاسخ مستندات هزینه حمل معتبر نیست.');
const decimal = (value: unknown, signed: boolean): string => {
  if (typeof value !== 'string' || value.length > 129 ||
    !(signed ? /^(?:0|-?[1-9][0-9]*)$/u : /^(?:0|[1-9][0-9]*)$/u).test(value)) throw invalid();
  return value;
};

/** This is documentary history, not a calculation of what to collect or refund.
 * Reject missing, incompatible, inconsistent or unbounded fields instead of
 * filling zeros or silently converting IRR strings to Number. */
export function parseShippingObservationReport(raw: unknown, range: ShippingObservationRange): ShippingObservationReport {
  const value = asRecord(raw);
  if (value.from !== range.from + 'T00:00:00.000Z' || value.toExclusive !== range.toExclusive + 'T00:00:00.000Z' ||
      (value.gatewayEnvironment !== 'sandbox' && value.gatewayEnvironment !== 'live') ||
      value.cohort !== 'PAID_PREPARED_ORDER_CREATION_UTC' || value.amountBasis !== 'LATEST_HISTORICAL_OBSERVATION_PER_ORDER' ||
      value.providerVerified !== false || value.financialAdjustmentAuthorized !== false) throw invalid();
  const fields = asRecord(value.counts), counts = {} as ShippingObservationReport['counts'];
  for (const key of countKeys) counts[key] = decimal(fields[key], false);
  for (const key of amountKeys) counts[key] = decimal(fields[key], key === 'observedGrossVarianceRial');
  const n = (key: CountKey | AmountKey) => BigInt(counts[key]);
  if (n('cohortOrderCount') !== n('unmeasuredOrders') + n('measuredWithoutCurrentAttestation') + n('attestedOrders') ||
      n('latestObservedOrders') !== n('currentDocumentObservedOrders') + n('historicalOrSupersededObservedOrders') ||
      n('latestObservedOrders') > n('cohortOrderCount') || n('currentDocumentObservedOrders') > n('attestedOrders') ||
      n('observedEstimatedShippingRial') - n('observedShippingDiscountRial') !== n('observedCustomerCollectedShippingRial') ||
      n('observedActualShippingCostRial') - n('observedEstimatedShippingRial') !== n('observedGrossVarianceRial') ||
      n('observedMerchantFundingBeforeSettlementRial') - n('observedCustomerCollectedOverActualCostRial') !==
        n('observedActualShippingCostRial') - n('observedCustomerCollectedShippingRial') ||
      (n('latestObservedOrders') === 0n && amountKeys.some(key => n(key) !== 0n))) throw invalid();
  return { from: value.from, toExclusive: value.toExclusive, gatewayEnvironment: value.gatewayEnvironment,
    cohort: value.cohort, amountBasis: value.amountBasis, providerVerified: false, financialAdjustmentAuthorized: false, counts };
}

export async function readShippingObservationReport(range: ShippingObservationRange, signal: AbortSignal) {
  const bounded = validateShippingObservationRange(range);
  const query = new URLSearchParams(bounded);
  const response = await apiFetch<unknown>(`/shipping/admin/financial-observations/report?${query}`, {
    token: getAccessToken(), signal,
  });
  return parseShippingObservationReport(response.data, bounded);
}
