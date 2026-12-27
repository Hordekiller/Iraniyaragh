import { expect, it, vi } from 'vitest';
import { parseShippingObservationReport, readShippingObservationReport, validateShippingObservationRange } from './shipping-observation-report-api';

const fetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiFetch: fetch }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'synthetic-token' }));
const range = { from: '2026-12-01', toExclusive: '2026-12-31' };
const fixture = {
  from: '2026-12-01T00:00:00.000Z', toExclusive: '2026-12-31T00:00:00.000Z', gatewayEnvironment: 'sandbox',
  cohort: 'PAID_PREPARED_ORDER_CREATION_UTC', amountBasis: 'LATEST_HISTORICAL_OBSERVATION_PER_ORDER',
  providerVerified: false, financialAdjustmentAuthorized: false,
  counts: {
    cohortOrderCount: '5', unmeasuredOrders: '2', measuredWithoutCurrentAttestation: '1', attestedOrders: '2',
    latestObservedOrders: '2', currentDocumentObservedOrders: '1', historicalOrSupersededObservedOrders: '1',
    observedEstimatedShippingRial: '9007199254740993', observedShippingDiscountRial: '5',
    observedCustomerCollectedShippingRial: '9007199254740988', observedActualShippingCostRial: '9007199254740995',
    observedGrossVarianceRial: '2', observedMerchantFundingBeforeSettlementRial: '8',
    observedCustomerCollectedOverActualCostRial: '1',
  },
};
it('reads only exact bounded inclusive-start/exclusive-end UTC dates and preserves large decimal IRR strings', async () => {
  fetch.mockResolvedValueOnce({ data: fixture });
  const signal = new AbortController().signal;
  expect(await readShippingObservationReport(range, signal)).toEqual(fixture);
  expect(fetch).toHaveBeenCalledWith('/shipping/admin/financial-observations/report?from=2026-12-01&toExclusive=2026-12-31',
    { token: 'synthetic-token', signal });
});
it.each([
  { from: '2026-12-01', toExclusive: '2027-01-02' },
  { from: '2026-02-29', toExclusive: '2026-03-01' },
  { from: '2026-12-31', toExclusive: '2026-12-30' },
  { from: '2026-12-01', toExclusive: '2026-12-01' },
  { from: '2026-1-01', toExclusive: '2026-01-02' },
])('rejects unsupported report date ranges: %j', value => expect(() => validateShippingObservationRange(value)).toThrow());
it.each([
  null, { ...fixture, from: '2026-01-01T00:00:00.000Z' },
  { ...fixture, gatewayEnvironment: 'unknown' }, { ...fixture, providerVerified: true },
  { ...fixture, financialAdjustmentAuthorized: true }, { ...fixture, amountBasis: 'CURRENT_BALANCE' },
  { ...fixture, counts: { ...fixture.counts, observedActualShippingCostRial: null } },
  { ...fixture, counts: { ...fixture.counts, observedActualShippingCostRial: '01' } },
  { ...fixture, counts: { ...fixture.counts, observedActualShippingCostRial: 3 } },
  { ...fixture, counts: { ...fixture.counts, observedActualShippingCostRial: '0'.repeat(200) } },
  { ...fixture, counts: { ...fixture.counts, cohortOrderCount: '4' } },
  { ...fixture, counts: { ...fixture.counts, latestObservedOrders: '0', currentDocumentObservedOrders: '0', historicalOrSupersededObservedOrders: '0' } },
  { ...fixture, counts: { ...fixture.counts, observedGrossVarianceRial: '3' } },
  { ...fixture, counts: { ...fixture.counts, observedMerchantFundingBeforeSettlementRial: '7' } },
])('fails closed on incompatible or inconsistent report %#', value => expect(() => parseShippingObservationReport(value, range)).toThrow());
