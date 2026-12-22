import { describe, expect, it } from 'vitest';
import { chargeableParcelWeight } from './chargeable-parcel-weight';

const parcel = { weightGrams: 2000, lengthMm: 700, widthMm: 250, heightMm: 200 };
const policy = { volumetricDivisorCm3PerKg: 5000, billingIncrementGrams: 500 };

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
      { volumetricDivisorCm3PerKg: 1000, billingIncrementGrams: 1 },
    )).toEqual({ actualGrams: 1n, volumetricGrams: 2n, chargeableGrams: 2n });
    expect(chargeableParcelWeight({ ...parcel, weightGrams: 7001 }, policy).chargeableGrams).toBe(7500n);
  });

  it('supports an explicitly actual-weight-only service without a default divisor', () => {
    expect(chargeableParcelWeight(parcel, { ...policy, volumetricDivisorCm3PerKg: null })).toEqual({
      actualGrams: 2000n, volumetricGrams: null, chargeableGrams: 2000n,
    });
  });

  it.each([0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid measurements and rules (%s)', value => {
    for (const field of ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'] as const) {
      expect(() => chargeableParcelWeight({ ...parcel, [field]: value }, policy)).toThrow(RangeError);
    }
    expect(() => chargeableParcelWeight(parcel, { ...policy, billingIncrementGrams: value })).toThrow(RangeError);
    expect(() => chargeableParcelWeight(parcel, { ...policy, volumetricDivisorCm3PerKg: value })).toThrow(RangeError);
  });

  it('does not silently lose precision when multiplying large safe integer dimensions', () => {
    const n = Number.MAX_SAFE_INTEGER;
    expect(chargeableParcelWeight(
      { weightGrams: 1, lengthMm: n, widthMm: n, heightMm: n },
      { volumetricDivisorCm3PerKg: 1, billingIncrementGrams: 1 },
    ).chargeableGrams).toBe(BigInt(n) ** 3n);
  });
});
