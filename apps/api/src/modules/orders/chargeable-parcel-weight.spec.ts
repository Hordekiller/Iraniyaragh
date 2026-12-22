import { describe, expect, it } from 'vitest';
import { chargeableParcelWeight, type ChargeableWeightPolicy } from './chargeable-parcel-weight';

const parcel = { weightGrams: 2000, lengthMm: 700, widthMm: 250, heightMm: 200 };
const policy = {
  ratingBasis: 'MAX_ACTUAL_VOLUMETRIC',
  billingRounding: 'CEIL_TO_INCREMENT',
  volumetricDivisorCm3PerKg: 5000,
  billingIncrementGrams: 500,
} as const satisfies ChargeableWeightPolicy;

describe('chargeableParcelWeight', () => {
  it('uses the greater of actual and volumetric weight', () => {
    expect(chargeableParcelWeight(parcel, policy)).toEqual({
      actualGrams: 2000n, volumetricGrams: 7000n, chargeableGrams: 7000n,
    });
    expect(chargeableParcelWeight({ ...parcel, weightGrams: 7200 }, policy).chargeableGrams).toBe(7500n);
  });

  it('rounds fractional volumetric grams and billing increments upward', () => {
    expect(chargeableParcelWeight(
      { weightGrams: 1, lengthMm: 11, widthMm: 11, heightMm: 11 },
      { ...policy, volumetricDivisorCm3PerKg: 1000, billingIncrementGrams: 1 },
    )).toEqual({ actualGrams: 1n, volumetricGrams: 2n, chargeableGrams: 2n });
    expect(chargeableParcelWeight({ ...parcel, weightGrams: 7001 }, policy).chargeableGrams).toBe(7500n);
  });

  it('supports an explicitly actual-weight-only service without a default divisor', () => {
    expect(chargeableParcelWeight(parcel, { ...policy, ratingBasis: 'ACTUAL_ONLY', volumetricDivisorCm3PerKg: null })).toEqual({
      actualGrams: 2000n, volumetricGrams: null, chargeableGrams: 2000n,
    });
    expect(chargeableParcelWeight(
      { ...parcel, weightGrams: 2001 },
      { ...policy, ratingBasis: 'ACTUAL_ONLY', volumetricDivisorCm3PerKg: null },
    )).toEqual({ actualGrams: 2001n, volumetricGrams: null, chargeableGrams: 2500n });
  });

  it.each([0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid measurements and rules (%s)', value => {
    for (const field of ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'] as const) {
      expect(() => chargeableParcelWeight({ ...parcel, [field]: value }, policy)).toThrow(RangeError);
    }
    expect(() => chargeableParcelWeight(parcel, { ...policy, billingIncrementGrams: value })).toThrow(RangeError);
    expect(() => chargeableParcelWeight(parcel, { ...policy, volumetricDivisorCm3PerKg: value })).toThrow(RangeError);
  });

  it('keeps exact boundaries and supports different approved carrier increments and divisors', () => {
    expect(chargeableParcelWeight({ ...parcel, weightGrams: 7000 }, policy).chargeableGrams).toBe(7000n);
    expect(chargeableParcelWeight(parcel, { ...policy, volumetricDivisorCm3PerKg: 6000, billingIncrementGrams: 1000 })).toEqual({
      actualGrams: 2000n, volumetricGrams: 5834n, chargeableGrams: 6000n,
    });
  });

  it.each([
    { ...policy, ratingBasis: 'ACTUAL_ONLY' },
    { ...policy, volumetricDivisorCm3PerKg: null },
    { ...policy, ratingBasis: 'UNSUPPORTED' },
    { ...policy, billingRounding: 'UNSUPPORTED' },
    { ...policy, billingRounding: undefined },
    { ...policy, ratingBasis: undefined },
    { ...policy, volumetricDivisorCm3PerKg: undefined },
  ])('fails closed on contradictory or unsupported provider policy (%j)', invalidPolicy => {
    expect(() => chargeableParcelWeight(parcel, invalidPolicy as ChargeableWeightPolicy)).toThrow(RangeError);
  });

  it('does not silently lose precision when multiplying large safe integer dimensions', () => {
    const n = Number.MAX_SAFE_INTEGER;
    expect(chargeableParcelWeight(
      { weightGrams: 1, lengthMm: n, widthMm: n, heightMm: n },
      { ...policy, volumetricDivisorCm3PerKg: 1, billingIncrementGrams: 1 },
    ).chargeableGrams).toBe(BigInt(n) ** 3n);
  });
});
