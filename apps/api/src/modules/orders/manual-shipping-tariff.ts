/**
 * Pure manual-rate engine for a single already-proven parcel. This is not a
 * checkout quote, packing algorithm, carrier API, promotion or tariff source.
 * Policies and request context must be selected by the server, using the
 * current verified geography and immutable approved tariff revision. No
 * inferred origin, wildcard destination, currency conversion or free-shipping
 * discount is performed here. Fixed ShippingMethod rates are unaffected.
 */

export type TariffLocation = { provinceId: string; cityId: string };
export type TariffDimensions = { lengthMm: number; widthMm: number; heightMm: number };
export type TariffClass = 'STANDARD' | 'HEAVY' | 'LONG' | 'BULKY' | 'FRAGILE' | 'RESTRICTED' | 'FREIGHT_ONLY';
export type TariffCostKey = 'PACKAGING' | 'INSURANCE' | `ADDITIONAL:${string}`;

type WeightTier = {
  /** Upper endpoint is inclusive; lower endpoint follows the previous tier. */
  upperInclusiveGrams: bigint;
  rateRials: bigint;
};
export type ManualZoneRate = {
  zoneId: string;
  /** Exact pairs from a single approved geography revision; never inferred from names. */
  destinations: readonly TariffLocation[];
  tiers: readonly WeightTier[];
} & ({ formula: 'TIER_TOTAL' } | { formula: 'BASE_PLUS_TIER'; baseRateRials: bigint });
export type ApprovedTariffCharge = {
  key: TariffCostKey;
  amountRials: bigint;
  approvalReference: string;
};
export type ManualShippingTariff = {
  methodCode: string;
  revision: string;
  approvalReference: string;
  geographyRevision: number;
  startsAt: Date;
  endsAt: Date;
  origin: TariffLocation;
  /** Package-specific policy, including any approved fixed package/insurance fees. */
  packageCode: string;
  allowedClasses: readonly TariffClass[];
  maxOuterDimensions: TariffDimensions;
  maxGrossWeightGrams: bigint;
  minChargeableWeightGrams: bigint;
  maxChargeableWeightGrams: bigint;
  /** Explicit business-approved per-parcel gross shipping bound; no default. */
  maxQuoteAmountRials: bigint;
  zones: readonly ManualZoneRate[];
  /** A canonical component key can appear here or in separateCharges, not both. */
  carrierIncludedCosts: readonly TariffCostKey[];
  separateCharges: readonly ApprovedTariffCharge[];
};
export type ManualTariffContext = {
  /** These values come from the server/revalidated current policy, never a customer request. */
  methodCode: string;
  expectedRevision: string;
  geographyRevision: number;
  now: Date;
  origin: TariffLocation;
  destination: TariffLocation;
  parcelCount: number;
  parcel: {
    packageCode: string;
    outer: TariffDimensions;
    actualWeightGrams: bigint;
    chargeableWeightGrams: bigint;
    classes: readonly TariffClass[];
  };
};
export type ManualTariffFailureReason =
  | 'NO_APPROVED_POLICY' | 'INVALID_POLICY' | 'INVALID_CONTEXT' | 'POLICY_CHANGED'
  | 'GEOGRAPHY_CHANGED' | 'TARIFF_NOT_EFFECTIVE' | 'ROUTE_NOT_COVERED' | 'PACKAGE_NOT_COVERED'
  | 'UNSUPPORTED_CLASS' | 'PARCEL_LIMIT_EXCEEDED' | 'MULTI_PARCEL_UNSUPPORTED'
  | 'NO_WEIGHT_RATE' | 'MONEY_LIMIT_EXCEEDED';
export type ManualTariffResult =
  | { ok: false; reason: ManualTariffFailureReason }
  | {
    ok: true;
    /** Gross shipping before the existing promotions engine applies discounts. */
    amountRials: bigint;
    breakdown: {
      carrierBaseRials: bigint;
      carrierTierRials: bigint;
      carrierRateRials: bigint;
      carrierIncludedCosts: TariffCostKey[];
      separateCharges: ApprovedTariffCharge[];
    };
    evidence: {
      methodCode: string; revision: string; approvalReference: string; geographyRevision: number;
      origin: TariffLocation; destination: TariffLocation; zoneId: string;
      packageCode: string; outer: TariffDimensions; actualWeightGrams: bigint; chargeableWeightGrams: bigint;
      tierUpperInclusiveGrams: bigint; maxQuoteAmountRials: bigint; classes: TariffClass[]; validUntil: Date;
    };
  };

const MAX_IRR = 9223372036854775807n;
const MAX_ZONES = 64;
const MAX_DESTINATIONS = 5000;
const MAX_TIERS = 100;
const MAX_COST_KEYS = 32;
const CLASSES: ReadonlySet<TariffClass> = new Set(['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY']);
// Match the existing checkout-address DELIVERY_DESTINATION_ID grammar without
// importing any Nest service into this pure calculator.
const DESTINATION_ID = /^[A-Za-z0-9_-]{1,40}$/u;
const METHOD_CODE = /^[a-z][a-z0-9-]{0,63}$/u;
const REVISION = /^[A-Za-z0-9._:-]{1,100}$/u;
const EXTRA_KEY = /^ADDITIONAL:[A-Z0-9_-]{1,48}$/u;

function stringMatches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}
function label(value: unknown, max = 160): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max &&
    value.trim() === value && !/\p{Cc}/u.test(value);
}
function positiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function positiveWeight(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n && value <= MAX_IRR;
}
function money(value: unknown, allowZero: boolean): value is bigint {
  return typeof value === 'bigint' && value >= (allowZero ? 0n : 1n) && value <= MAX_IRR;
}
function date(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}
function location(value: unknown): value is TariffLocation {
  if (!value || typeof value !== 'object') return false;
  const item = value as TariffLocation;
  return stringMatches(item.provinceId, DESTINATION_ID) && stringMatches(item.cityId, DESTINATION_ID);
}
function locationKey(value: TariffLocation): string { return `${value.provinceId}:${value.cityId}`; }
function dimensions(value: unknown): value is TariffDimensions {
  if (!value || typeof value !== 'object') return false;
  const item = value as TariffDimensions;
  return positiveInt(item.lengthMm) && positiveInt(item.widthMm) && positiveInt(item.heightMm);
}
function fits(value: TariffDimensions, limit: TariffDimensions): boolean {
  return value.lengthMm <= limit.lengthMm && value.widthMm <= limit.widthMm && value.heightMm <= limit.heightMm;
}
function classes(value: unknown): value is readonly TariffClass[] {
  return Array.isArray(value) && value.length > 0 && value.length <= CLASSES.size &&
    value.every((c: TariffClass) => CLASSES.has(c)) && new Set(value).size === value.length;
}
function costKey(value: unknown): value is TariffCostKey {
  return value === 'PACKAGING' || value === 'INSURANCE' ||
    (stringMatches(value, EXTRA_KEY) && value !== 'ADDITIONAL:PACKAGING' && value !== 'ADDITIONAL:INSURANCE');
}
function failure(reason: ManualTariffFailureReason): ManualTariffResult {
  return { ok: false, reason };
}

/** Costs in the rate are immutable evidence. No implicit surcharge is added. */
export function calculateManualShippingTariff(
  policy: ManualShippingTariff | null | undefined,
  context: ManualTariffContext,
): ManualTariffResult {
  if (policy === null || policy === undefined) return failure('NO_APPROVED_POLICY');
  if (!stringMatches(policy.methodCode, METHOD_CODE) || !stringMatches(policy.revision, REVISION) ||
      !label(policy.approvalReference) || !positiveInt(policy.geographyRevision) ||
      !date(policy.startsAt) || !date(policy.endsAt) || policy.startsAt >= policy.endsAt ||
      !location(policy.origin) || !label(policy.packageCode, 128) || !classes(policy.allowedClasses) ||
      !dimensions(policy.maxOuterDimensions) || !positiveWeight(policy.maxGrossWeightGrams) ||
      !positiveWeight(policy.minChargeableWeightGrams) || !positiveWeight(policy.maxChargeableWeightGrams) ||
      policy.minChargeableWeightGrams > policy.maxChargeableWeightGrams || !money(policy.maxQuoteAmountRials, false) ||
      !Array.isArray(policy.zones) || policy.zones.length === 0 || policy.zones.length > MAX_ZONES ||
      !Array.isArray(policy.carrierIncludedCosts) || policy.carrierIncludedCosts.length > MAX_COST_KEYS ||
      !Array.isArray(policy.separateCharges) || policy.separateCharges.length > MAX_COST_KEYS) {
    return failure('INVALID_POLICY');
  }
  if (!context || !stringMatches(context.methodCode, METHOD_CODE) ||
      !stringMatches(context.expectedRevision, REVISION) || !positiveInt(context.geographyRevision) ||
      !date(context.now) || !location(context.origin) || !location(context.destination) ||
      !positiveInt(context.parcelCount) || !context.parcel || !label(context.parcel.packageCode, 128) ||
      !dimensions(context.parcel.outer) || !positiveWeight(context.parcel.actualWeightGrams) ||
      !positiveWeight(context.parcel.chargeableWeightGrams) ||
      context.parcel.chargeableWeightGrams < context.parcel.actualWeightGrams || !classes(context.parcel.classes)) {
    return failure('INVALID_CONTEXT');
  }

  // Reject duplicates and overlaps even in unused destination zones, before
  // selecting a rate. A charge key is semantic, not a display label.
  const seenCosts = new Set<TariffCostKey>();
  for (const key of policy.carrierIncludedCosts) {
    if (!costKey(key) || seenCosts.has(key)) return failure('INVALID_POLICY');
    seenCosts.add(key);
  }
  let additionalTotal = 0n;
  for (const charge of policy.separateCharges) {
    if (!charge || !costKey(charge.key) || seenCosts.has(charge.key) ||
        !money(charge.amountRials, false) || !label(charge.approvalReference)) return failure('INVALID_POLICY');
    seenCosts.add(charge.key);
    additionalTotal += charge.amountRials;
    if (additionalTotal > policy.maxQuoteAmountRials) return failure('MONEY_LIMIT_EXCEEDED');
  }

  const zoneIds = new Set<string>();
  const destinationKeys = new Set<string>();
  let selectedZone: ManualZoneRate | undefined;
  const requestedDestination = locationKey(context.destination);
  for (const zone of policy.zones) {
    if (!zone || !stringMatches(zone.zoneId, DESTINATION_ID) || zoneIds.has(zone.zoneId) ||
        !Array.isArray(zone.destinations) || zone.destinations.length === 0 ||
        zone.destinations.length > MAX_DESTINATIONS - destinationKeys.size ||
        !Array.isArray(zone.tiers) || zone.tiers.length === 0 || zone.tiers.length > MAX_TIERS ||
        (zone.formula !== 'TIER_TOTAL' && zone.formula !== 'BASE_PLUS_TIER') ||
        (zone.formula === 'TIER_TOTAL' && 'baseRateRials' in zone) ||
        (zone.formula === 'BASE_PLUS_TIER' && !money(zone.baseRateRials, true))) return failure('INVALID_POLICY');
    zoneIds.add(zone.zoneId);
    for (const destination of zone.destinations) {
      if (!location(destination)) return failure('INVALID_POLICY');
      const key = locationKey(destination);
      if (destinationKeys.has(key)) return failure('INVALID_POLICY');
      destinationKeys.add(key);
      if (requestedDestination === key) selectedZone = zone;
    }
    let previous = policy.minChargeableWeightGrams - 1n;
    for (const tier of zone.tiers) {
      if (!tier || !positiveWeight(tier.upperInclusiveGrams) || tier.upperInclusiveGrams <= previous ||
          tier.upperInclusiveGrams > policy.maxChargeableWeightGrams ||
          !money(tier.rateRials, zone.formula === 'BASE_PLUS_TIER')) return failure('INVALID_POLICY');
      previous = tier.upperInclusiveGrams;
      const base = zone.formula === 'BASE_PLUS_TIER' ? zone.baseRateRials : 0n;
      const carrierRate = base + tier.rateRials;
      // A paid shipping tariff may not silently become free. Existing fixed
      // pickup rates and downstream promotions are deliberately separate.
      if (carrierRate === 0n) return failure('INVALID_POLICY');
      if (carrierRate > policy.maxQuoteAmountRials || carrierRate + additionalTotal > policy.maxQuoteAmountRials) return failure('MONEY_LIMIT_EXCEEDED');
    }
    if (previous !== policy.maxChargeableWeightGrams) return failure('INVALID_POLICY');
  }

  if (policy.methodCode !== context.methodCode || policy.revision !== context.expectedRevision) return failure('POLICY_CHANGED');
  if (policy.geographyRevision !== context.geographyRevision) return failure('GEOGRAPHY_CHANGED');
  // Half-open policy validity avoids two rates becoming valid at the same instant.
  if (context.now < policy.startsAt || context.now >= policy.endsAt) return failure('TARIFF_NOT_EFFECTIVE');
  if (locationKey(policy.origin) !== locationKey(context.origin) || !selectedZone) return failure('ROUTE_NOT_COVERED');
  if (context.parcelCount !== 1) return failure('MULTI_PARCEL_UNSUPPORTED');
  if (policy.packageCode !== context.parcel.packageCode) return failure('PACKAGE_NOT_COVERED');
  if (context.parcel.classes.some(c => c === 'RESTRICTED' || !policy.allowedClasses.includes(c))) return failure('UNSUPPORTED_CLASS');
  if (!fits(context.parcel.outer, policy.maxOuterDimensions) ||
      context.parcel.actualWeightGrams > policy.maxGrossWeightGrams) return failure('PARCEL_LIMIT_EXCEEDED');
  if (context.parcel.chargeableWeightGrams < policy.minChargeableWeightGrams ||
      context.parcel.chargeableWeightGrams > policy.maxChargeableWeightGrams) return failure('NO_WEIGHT_RATE');
  const tier = selectedZone.tiers.find(row => context.parcel.chargeableWeightGrams <= row.upperInclusiveGrams);
  if (!tier) return failure('NO_WEIGHT_RATE');

  const carrierBaseRials = selectedZone.formula === 'BASE_PLUS_TIER' ? selectedZone.baseRateRials : 0n;
  const carrierTierRials = tier.rateRials;
  const carrierRateRials = carrierBaseRials + carrierTierRials;
  return {
    ok: true, amountRials: carrierRateRials + additionalTotal,
    breakdown: {
      carrierBaseRials, carrierTierRials, carrierRateRials,
      carrierIncludedCosts: [...policy.carrierIncludedCosts],
      separateCharges: policy.separateCharges.map(charge => ({ ...charge })),
    },
    evidence: {
      methodCode: policy.methodCode, revision: policy.revision, approvalReference: policy.approvalReference,
      geographyRevision: policy.geographyRevision, origin: { ...context.origin }, destination: { ...context.destination },
      zoneId: selectedZone.zoneId, packageCode: context.parcel.packageCode, outer: { ...context.parcel.outer },
      actualWeightGrams: context.parcel.actualWeightGrams, chargeableWeightGrams: context.parcel.chargeableWeightGrams,
      tierUpperInclusiveGrams: tier.upperInclusiveGrams, maxQuoteAmountRials: policy.maxQuoteAmountRials,
      classes: [...context.parcel.classes].sort((a, b) => a < b ? -1 : a > b ? 1 : 0), validUntil: new Date(policy.endsAt),
    },
  };
}
