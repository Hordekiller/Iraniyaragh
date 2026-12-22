/** Physical measurements of an already planned package, including packaging. */
export type PackedParcel = {
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
};

/** Explicit carrier contract rules; never infer a divisor or rounding increment. */
export type ChargeableWeightPolicy = {
  volumetricDivisorCm3PerKg: number | null;
  billingIncrementGrams: number;
};

function positiveInteger(value: number, field: string): bigint {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${field} must be a positive safe integer`);
  }
  return BigInt(value);
}

function ceilDivide(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

/**
 * Computes chargeable grams for a packed parcel, not an unpacked cart.
 * A null divisor explicitly represents an approved actual-weight-only service.
 * With mm³ and a cm³/kg divisor, the quotient is grams.
 * This is not a shipping quote: eligibility, tariff and fees are separate.
 */
export function chargeableParcelWeight(
  parcel: PackedParcel,
  policy: ChargeableWeightPolicy,
) {
  const actualGrams = positiveInteger(parcel.weightGrams, 'weightGrams');
  const length = positiveInteger(parcel.lengthMm, 'lengthMm');
  const width = positiveInteger(parcel.widthMm, 'widthMm');
  const height = positiveInteger(parcel.heightMm, 'heightMm');
  const increment = positiveInteger(policy.billingIncrementGrams, 'billingIncrementGrams');
  const volumetricGrams = policy.volumetricDivisorCm3PerKg === null
    ? null
    : ceilDivide(length * width * height, positiveInteger(policy.volumetricDivisorCm3PerKg, 'volumetricDivisorCm3PerKg'));
  const basis = volumetricGrams !== null && volumetricGrams > actualGrams
    ? volumetricGrams
    : actualGrams;
  const chargeableGrams = ceilDivide(basis, increment) * increment;
  return { actualGrams, volumetricGrams, chargeableGrams };
}
