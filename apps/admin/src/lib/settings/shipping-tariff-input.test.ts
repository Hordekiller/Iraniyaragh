import { describe, expect, it } from 'vitest';
import { buildTariffDraft, emptyCharge, emptyTariffDraft, emptyZone, sameFamily, validFamily } from './shipping-tariff-input';
import type { TariffReference } from './shipping-tariffs-api';
export const fixtureReference: TariffReference = {
  methodCode: 'post', shippingMethodId: 'm1', methodPolicyRevision: 'policy-1', methodActive: false, packageCode: 'box', packageRevisionId: 'pkg1',
  packageRevision: 1, packageStatus: 'DRAFT', packageLimits: { emptyWeightGrams: 50, maxGrossWeightGrams: 3000, outerLengthMm: 100, outerWidthMm: 50, outerHeightMm: 40, allowedClasses: ['STANDARD', 'RESTRICTED'] },
  geographyVersion: 1, geographySnapshotSha256: 'a'.repeat(64), originProvinceId: 'p1', originCityId: 'c1', expectedRevision: null,
  packageCostProvenance: 'UNAVAILABLE', approvalAvailable: false, quoteEligible: false,
};
export const fixtureDraft = () => ({
  ...emptyTariffDraft(), sourceReference: 'source', reason: 'sheet', startsAt: '2025-01-01T10:00', endsAt: '2027-01-01T10:00',
  allowedClasses: ['STANDARD'] as const as ['STANDARD'], maxOuterLengthMm: '100', maxOuterWidthMm: '50', maxOuterHeightMm: '40', maxGrossWeightGrams: '3000',
  minChargeableWeightGrams: '100', maxChargeableWeightGrams: '3000', maxQuoteAmountRial: '10000', billingIncrementGrams: '100',
  ratingBasis: 'ACTUAL_ONLY' as const, zones: [{ ...emptyZone(), code: 'near', formula: 'TIER_TOTAL' as const,
    destinations: [{ provinceId: 'p2', cityId: 'c2' }], tiers: [{ upperInclusiveGrams: '3000', rateRial: '500' }] }],
});
describe('tariff draft input', () => {
  it('uses the exact server snapshot, rejects unknown family and preserves integer strings/null', () => {
    const input = buildTariffDraft(fixtureReference, fixtureDraft());
    expect(input).toMatchObject({ expectedRevision: null, expectedPackageRevisionId: 'pkg1', expectedMethodPolicyRevision: 'policy-1', expectedGeographyVersion: 1,
      expectedGeographySnapshotSha256: 'a'.repeat(64), maxQuoteAmountRial: '10000', volumetricDivisorCm3PerKg: null, charges: [], zones: [{ baseRateRial: null }] });
    expect(validFamily(fixtureReference)).toBe(true);
    expect(validFamily({ ...fixtureReference, originCityId: '' })).toBe(false);
    expect(sameFamily(fixtureReference, { ...fixtureReference, packageCode: 'other' })).toBe(false);
    expect(sameFamily(fixtureReference, fixtureReference)).toBe(true);
  });
  it('requires explicit complete valid rates, class bounds, distinct exact destinations and charge semantics', () => {
    const f = fixtureDraft(), zone = f.zones[0];
    const included = { ...emptyCharge(), key: 'INSURANCE', treatment: 'CARRIER_INCLUDED' as const, approvalReference: 'receipt' };
    const separate = { ...included, key: 'PACKAGING', treatment: 'SEPARATE' as const, amountRial: '100' };
    const input = buildTariffDraft(fixtureReference, { ...f, charges: [included, separate], ratingBasis: 'MAX_ACTUAL_VOLUMETRIC', volumetricDivisorCm3PerKg: '5000',
      zones: [{ ...zone, formula: 'BASE_PLUS_TIER', baseRateRial: '0' }] });
    expect(input.charges.map(c=>c.amountRial)).toEqual([null, '100']);
    expect(input.volumetricDivisorCm3PerKg).toBe(5000);
    const invalid = [
      { ...f, endsAt: f.startsAt }, { ...f, startsAt: '' }, { ...f, reason: ' ' }, { ...f, allowedClasses: [] },
      { ...f, allowedClasses: ['HEAVY'] }, { ...f, allowedClasses: ['STANDARD', 'STANDARD'] }, { ...f, maxOuterLengthMm: '99' },
      { ...f, maxOuterWidthMm: '49' }, { ...f, maxOuterHeightMm: '39' }, { ...f, maxGrossWeightGrams: '50' }, { ...f, maxGrossWeightGrams: '3001' },
      { ...f, minChargeableWeightGrams: '3001' }, { ...f, maxGrossWeightGrams: '1.2' }, { ...f, maxQuoteAmountRial: '9223372036854775808' },
      { ...f, ratingBasis: '' }, { ...f, ratingBasis: 'MAX_ACTUAL_VOLUMETRIC' }, { ...f, billingIncrementGrams: '0' },
      { ...f, zones: [] }, { ...f, zones: [zone, zone] }, { ...f, zones: [{ ...zone, code: 'invalid code' }] }, { ...f, zones: [{ ...zone, formula: '' }] },
      { ...f, zones: [{ ...zone, destinations: [] }] }, { ...f, zones: [{ ...zone, destinations: [zone.destinations[0], zone.destinations[0]] }] },
      { ...f, zones: [{ ...zone, tiers: [] }] }, { ...f, zones: [{ ...zone, tiers: [{ upperInclusiveGrams: '2999', rateRial: '100' }] }] },
      { ...f, zones: [{ ...zone, tiers: [{ upperInclusiveGrams: '3000', rateRial: '0' }] }] }, { ...f, zones: [{ ...zone, tiers: [zone.tiers[0], zone.tiers[0]] }] },
      { ...f, charges: [separate, separate] }, { ...f, charges: [{ ...separate, amountRial: '0' }] },
      { ...f, charges: [{ ...separate, amountRial: '10001' }] }, { ...f, charges: [{ ...separate, amountRial: '9900' }] },
      { ...f, charges: [{ ...separate, key: 'ADDITIONAL:PACKAGING' }] }, { ...f, charges: [{ ...included, treatment: '' }] },
    ];
    for (const draft of invalid) expect(() => buildTariffDraft(fixtureReference, draft as Parameters<typeof buildTariffDraft>[1])).toThrow();
  });
});
