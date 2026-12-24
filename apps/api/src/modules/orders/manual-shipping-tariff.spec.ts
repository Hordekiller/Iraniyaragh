import { describe, expect, it } from 'vitest';
import { calculateManualShippingTariff, type ManualShippingTariff, type ManualTariffContext, type ManualTariffResult, type ManualZoneRate } from './manual-shipping-tariff';

const origin = { provinceId: 'alborz', cityId: 'karaj' };
const local = { provinceId: 'tehran-province', cityId: 'tehran-city' };
const distant = { provinceId: 'isfahan-province', cityId: 'isfahan-city' };
const start = new Date('2026-12-01T00:00:00Z');
const end = new Date('2027-01-01T00:00:00Z');
const now = new Date('2026-12-22T18:00:00Z');
const near: ManualZoneRate = {
  zoneId: 'near', destinations: [local], formula: 'TIER_TOTAL',
  tiers: [
    { upperInclusiveGrams: 1000n, rateRials: 200000n },
    { upperInclusiveGrams: 5000n, rateRials: 300000n },
    { upperInclusiveGrams: 10000n, rateRials: 500000n },
  ],
};
const far: ManualZoneRate = {
  zoneId: 'far', destinations: [distant], formula: 'BASE_PLUS_TIER', baseRateRials: 100000n,
  tiers: [
    { upperInclusiveGrams: 1000n, rateRials: 200000n },
    { upperInclusiveGrams: 5000n, rateRials: 300000n },
    { upperInclusiveGrams: 10000n, rateRials: 600000n },
  ],
};
const tariff: ManualShippingTariff = {
  methodCode: 'verified-manual', revision: 'tariff-rev-1', approvalReference: 'test-fixture-approval',
  geographyRevision: 7, startsAt: start, endsAt: end, origin,
  packageCode: 'medium-box', allowedClasses: ['STANDARD', 'LONG'],
  maxOuterDimensions: { lengthMm: 1000, widthMm: 500, heightMm: 500 },
  maxGrossWeightGrams: 9000n, minChargeableWeightGrams: 500n, maxChargeableWeightGrams: 10000n,
  maxQuoteAmountRials: 1000000n,
  zones: [near, far], carrierIncludedCosts: ['INSURANCE'],
  separateCharges: [
    { key: 'PACKAGING', amountRials: 20000n, approvalReference: 'fixture-packaging' },
    { key: 'ADDITIONAL:HANDLING', amountRials: 10000n, approvalReference: 'fixture-handling' },
  ],
};
const context: ManualTariffContext = {
  methodCode: tariff.methodCode, expectedRevision: tariff.revision, geographyRevision: 7,
  now, origin, destination: local, parcelCount: 1,
  parcel: {
    packageCode: 'medium-box', actualWeightGrams: 700n, chargeableWeightGrams: 1000n,
    outer: { lengthMm: 700, widthMm: 200, heightMm: 100 }, classes: ['STANDARD', 'LONG'],
  },
};

function success(result: ManualTariffResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
function withWeight(chargeableWeightGrams: bigint, actualWeightGrams = 500n): ManualTariffContext {
  return { ...context, parcel: { ...context.parcel, actualWeightGrams, chargeableWeightGrams } };
}

describe('calculateManualShippingTariff', () => {
  it('calculates a normal zone-tier rate plus approved non-overlapping charges in integer IRR', () => {
    const result = success(calculateManualShippingTariff(tariff, context));
    expect(result.amountRials).toBe(230000n);
    expect(result.breakdown).toEqual({
      carrierBaseRials: 0n, carrierTierRials: 200000n, carrierRateRials: 200000n,
      carrierIncludedCosts: ['INSURANCE'], separateCharges: tariff.separateCharges,
    });
    expect(result.evidence).toMatchObject({
      methodCode: tariff.methodCode, revision: tariff.revision, geographyRevision: 7, origin, destination: local,
      zoneId: 'near', packageCode: 'medium-box', actualWeightGrams: 700n, chargeableWeightGrams: 1000n,
      tierUpperInclusiveGrams: 1000n, maxQuoteAmountRials: 1000000n, classes: ['LONG', 'STANDARD'], validUntil: end,
    });
    expect(result.evidence.validUntil).not.toBe(tariff.endsAt);
    expect(result.evidence.classes).not.toBe(context.parcel.classes);
    const reversed = success(calculateManualShippingTariff(tariff, { ...context, parcel: { ...context.parcel, classes: ['LONG', 'STANDARD'] } }));
    expect(reversed.evidence.classes).toEqual(result.evidence.classes);
  });
  it('sorts class evidence deterministically using an explicit comparator without changing the input', () => {
    const classes = ['FRAGILE', 'STANDARD', 'BULKY', 'HEAVY', 'LONG', 'FREIGHT_ONLY'] as const;
    const multiClassTariff = { ...tariff, allowedClasses: classes };
    const multiClassContext = { ...context, parcel: { ...context.parcel, classes } };
    const expected = ['BULKY', 'FRAGILE', 'FREIGHT_ONLY', 'HEAVY', 'LONG', 'STANDARD'];
    expect(success(calculateManualShippingTariff(multiClassTariff, multiClassContext)).evidence.classes).toEqual(expected);
    expect(success(calculateManualShippingTariff(multiClassTariff, {
      ...multiClassContext, parcel: { ...multiClassContext.parcel, classes: [...classes].reverse() },
    })).evidence.classes).toEqual(expected);
    expect(classes[0]).toBe('FRAGILE');
  });
  it('uses explicit base-plus-tier semantics only for a policy that approves them', () => {
    const result = success(calculateManualShippingTariff(tariff, { ...context, destination: distant }));
    expect(result.amountRials).toBe(330000n);
    expect(result.breakdown).toMatchObject({ carrierBaseRials: 100000n, carrierTierRials: 200000n, carrierRateRials: 300000n });
  });
  it.each([
    [500n, 230000n], [1000n, 230000n], [1001n, 330000n], [5000n, 330000n], [5001n, 530000n], [10000n, 530000n],
  ])('uses inclusive upper tier boundaries at %s grams', (grams, expected) => {
    expect(success(calculateManualShippingTariff(tariff, withWeight(grams))).amountRials).toBe(expected);
  });
  it('fails closed outside the approved weight range instead of using a fallback cheapest rate', () => {
    expect(calculateManualShippingTariff(tariff, withWeight(499n, 400n))).toEqual({ ok: false, reason: 'NO_WEIGHT_RATE' });
    expect(calculateManualShippingTariff(tariff, withWeight(10001n))).toEqual({ ok: false, reason: 'NO_WEIGHT_RATE' });
  });
  it('matches exact origin and destination city/province pairs, without wildcard or names', () => {
    expect(calculateManualShippingTariff(tariff, { ...context, destination: { ...local, cityId: 'unknown' } })).toEqual({
      ok: false, reason: 'ROUTE_NOT_COVERED',
    });
    expect(calculateManualShippingTariff(tariff, { ...context, destination: { ...local, provinceId: distant.provinceId } })).toEqual({
      ok: false, reason: 'ROUTE_NOT_COVERED',
    });
    expect(calculateManualShippingTariff(tariff, { ...context, origin: { ...origin, cityId: 'another' } })).toEqual({
      ok: false, reason: 'ROUTE_NOT_COVERED',
    });
  });
  it('rejects duplicate or ambiguous zone membership and duplicate zone IDs', () => {
    expect(calculateManualShippingTariff({ ...tariff, zones: [near, { ...far, destinations: [local] }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, zones: [near, { ...far, zoneId: near.zoneId }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, zones: [{ ...near, destinations: [local, local] }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
  });
  it('binds method, immutable current tariff revision, geography and validity dates', () => {
    expect(calculateManualShippingTariff(tariff, { ...context, expectedRevision: 'stale-rev' })).toEqual({ ok: false, reason: 'POLICY_CHANGED' });
    expect(calculateManualShippingTariff(tariff, { ...context, methodCode: 'wrong-method' })).toEqual({ ok: false, reason: 'POLICY_CHANGED' });
    expect(calculateManualShippingTariff(tariff, { ...context, geographyRevision: 8 })).toEqual({ ok: false, reason: 'GEOGRAPHY_CHANGED' });
    expect(calculateManualShippingTariff(tariff, { ...context, now: new Date(start.getTime() - 1) })).toEqual({ ok: false, reason: 'TARIFF_NOT_EFFECTIVE' });
    expect(calculateManualShippingTariff(tariff, { ...context, now: start }).ok).toBe(true);
    expect(calculateManualShippingTariff(tariff, { ...context, now: new Date(end.getTime() - 1) }).ok).toBe(true);
    expect(calculateManualShippingTariff(tariff, { ...context, now: end })).toEqual({ ok: false, reason: 'TARIFF_NOT_EFFECTIVE' });
  });
  it('checks package code, actual weight, chargeable weight, all classes and outer dimension caps', () => {
    expect(calculateManualShippingTariff(tariff, { ...context, parcel: { ...context.parcel, packageCode: 'another' } })).toEqual({
      ok: false, reason: 'PACKAGE_NOT_COVERED',
    });
    expect(calculateManualShippingTariff(tariff, withWeight(9500n, 9001n))).toEqual({ ok: false, reason: 'PARCEL_LIMIT_EXCEEDED' });
    expect(calculateManualShippingTariff(tariff, withWeight(9000n, 9000n)).ok).toBe(true);
    expect(calculateManualShippingTariff(tariff, withWeight(1000n, 1001n))).toEqual({ ok: false, reason: 'INVALID_CONTEXT' });
    expect(calculateManualShippingTariff(tariff, { ...context, parcel: { ...context.parcel, outer: { lengthMm: 1001, widthMm: 200, heightMm: 100 } } })).toEqual({
      ok: false, reason: 'PARCEL_LIMIT_EXCEEDED',
    });
    expect(calculateManualShippingTariff(tariff, { ...context, parcel: { ...context.parcel, classes: ['STANDARD', 'FRAGILE'] } })).toEqual({
      ok: false, reason: 'UNSUPPORTED_CLASS',
    });
    expect(calculateManualShippingTariff({ ...tariff, allowedClasses: ['RESTRICTED'] }, {
      ...context, parcel: { ...context.parcel, classes: ['RESTRICTED'] },
    })).toEqual({ ok: false, reason: 'UNSUPPORTED_CLASS' });
    expect(calculateManualShippingTariff(tariff, { ...context, parcelCount: 2 })).toEqual({ ok: false, reason: 'MULTI_PARCEL_UNSUPPORTED' });
  });
  it('rejects unknown policy, invalid window, empty rate table, overlapping tiers and incomplete coverage', () => {
    expect(calculateManualShippingTariff(undefined, context)).toEqual({ ok: false, reason: 'NO_APPROVED_POLICY' });
    expect(calculateManualShippingTariff(null, context)).toEqual({ ok: false, reason: 'NO_APPROVED_POLICY' });
    expect(calculateManualShippingTariff({ ...tariff, startsAt: end }, context)).toEqual({ ok: false, reason: 'INVALID_POLICY' });
    expect(calculateManualShippingTariff({ ...tariff, zones: [] }, context)).toEqual({ ok: false, reason: 'INVALID_POLICY' });
    expect(calculateManualShippingTariff({ ...tariff, zones: [{ ...near, tiers: [] }] }, context)).toEqual({ ok: false, reason: 'INVALID_POLICY' });
    expect(calculateManualShippingTariff({ ...tariff, zones: [{ ...near, tiers: [...near.tiers].reverse() }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, zones: [{ ...near, tiers: near.tiers.slice(0, -1) }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
  });
  it('rejects duplicate extra keys, bundled costs charged again and unapproved extra costs', () => {
    const insurance = { key: 'INSURANCE', amountRials: 1000n, approvalReference: 'test' } as const;
    expect(calculateManualShippingTariff({ ...tariff, separateCharges: [insurance] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, separateCharges: [tariff.separateCharges[0], tariff.separateCharges[0]] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, carrierIncludedCosts: ['INSURANCE', 'INSURANCE'] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, separateCharges: [{ ...tariff.separateCharges[0], approvalReference: '' }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    expect(calculateManualShippingTariff({ ...tariff, separateCharges: [{ ...tariff.separateCharges[0], key: 'ADDITIONAL:PACKAGING' }] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
  });
  it('keeps free shipping and zero fixed pickup outside this paid tariff engine', () => {
    const noCharge: ManualZoneRate = { ...near, tiers: [{ upperInclusiveGrams: 10000n, rateRials: 0n }] };
    expect(calculateManualShippingTariff({ ...tariff, zones: [noCharge], separateCharges: [] }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
    const baseOnly: ManualZoneRate = { ...far, tiers: [{ upperInclusiveGrams: 10000n, rateRials: 0n }] };
    const baseResult = success(calculateManualShippingTariff({ ...tariff, zones: [baseOnly], separateCharges: [] }, { ...context, destination: distant }));
    expect(baseResult.amountRials).toBe(100000n);
    expect(baseResult.breakdown.carrierTierRials).toBe(0n);
  });
  it('requires an explicit positive business cap and validates all rate tiers plus charges against it', () => {
    for (const invalid of [undefined, 0n, -1n, 1000000, '1000000', 9223372036854775808n]) {
      expect(calculateManualShippingTariff({ ...tariff, maxQuoteAmountRials: invalid } as ManualShippingTariff, context)).toEqual({
        ok: false, reason: 'INVALID_POLICY',
      });
    }
    const exactLimit = { ...tariff, zones: [near], maxQuoteAmountRials: 530000n };
    expect(success(calculateManualShippingTariff(exactLimit, withWeight(10000n))).amountRials).toBe(530000n);
    // The requested first tier would fit, but the unselected higher tier would exceed the policy cap.
    expect(calculateManualShippingTariff({ ...exactLimit, maxQuoteAmountRials: 529999n }, context)).toEqual({
      ok: false, reason: 'MONEY_LIMIT_EXCEEDED',
    });
    expect(calculateManualShippingTariff({ ...tariff, maxQuoteAmountRials: 229999n }, context)).toEqual({
      ok: false, reason: 'MONEY_LIMIT_EXCEEDED',
    });
  });
  it('rejects non-BigInt or negative IRR amounts, supports the exact storage boundary, and rejects overflow', () => {
    const max = 9223372036854775807n;
    const maxTier: ManualZoneRate = { ...near, tiers: [{ upperInclusiveGrams: 10000n, rateRials: max }] };
    expect(success(calculateManualShippingTariff({ ...tariff, zones: [maxTier], separateCharges: [], maxQuoteAmountRials: max }, context)).amountRials).toBe(max);
    expect(calculateManualShippingTariff({ ...tariff, zones: [maxTier], maxQuoteAmountRials: max }, context)).toEqual({ ok: false, reason: 'MONEY_LIMIT_EXCEEDED' });
    const overflowing: ManualZoneRate = { ...far, baseRateRials: max, tiers: [{ upperInclusiveGrams: 10000n, rateRials: 1n }] };
    expect(calculateManualShippingTariff({ ...tariff, zones: [overflowing], separateCharges: [], maxQuoteAmountRials: max }, context)).toEqual({
      ok: false, reason: 'MONEY_LIMIT_EXCEEDED',
    });
    for (const invalid of [-1n, max + 1n, 1, '1000']) {
      const badTier = { ...maxTier, tiers: [{ upperInclusiveGrams: 10000n, rateRials: invalid }] } as ManualZoneRate;
      expect(calculateManualShippingTariff({ ...tariff, zones: [badTier] }, context)).toEqual({ ok: false, reason: 'INVALID_POLICY' });
    }
  });
  it('fails closed on malformed context and oversized configuration', () => {
    expect(calculateManualShippingTariff(tariff, { ...context, now: new Date(NaN) })).toEqual({ ok: false, reason: 'INVALID_CONTEXT' });
    expect(calculateManualShippingTariff(tariff, { ...context, destination: { provinceId: '', cityId: 'x' } })).toEqual({ ok: false, reason: 'INVALID_CONTEXT' });
    expect(calculateManualShippingTariff(tariff, { ...context, parcel: { ...context.parcel, actualWeightGrams: 0n } })).toEqual({ ok: false, reason: 'INVALID_CONTEXT' });
    expect(calculateManualShippingTariff({ ...tariff, zones: Array.from({ length: 65 }, () => near) }, context)).toEqual({
      ok: false, reason: 'INVALID_POLICY',
    });
  });
});
