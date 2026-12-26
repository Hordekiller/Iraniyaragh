/**
 * Versioned, pure fingerprint for server-derived shipping quote evidence.
 * This is not authorization, a quote store, a pricing engine or a signature.
 * At checkout use the original issuedAt, reload/recompute every current fact
 * in the same short transaction as validation/one-time consumption, and
 * compare against the stored fingerprint. Never trust a client-supplied hash.
 * Provider IO belongs outside the DB transaction; re-check current revisions
 * after obtaining it. Fixed-price quotes remain unaffected.
 */
import { createHash } from 'node:crypto';
import { MAX_CART_LINES, MAX_CART_QUANTITY } from './cart.constants';

type Location = { provinceId: string; cityId: string };
type Dimensions = { lengthMm: number; widthMm: number; heightMm: number };
type ShippingClass = 'STANDARD' | 'HEAVY' | 'LONG' | 'BULKY' | 'FRAGILE' | 'RESTRICTED' | 'FREIGHT_ONLY';
export type ShippingSkuEvidence = {
  variantId: string;
  sku: string;
  variantVersion: number;
  quantity: number;
  unitPriceRials: bigint;
  measurementStatus: 'VERIFIED';
  measuredAt: Date;
  unitWeightGrams: bigint;
  dimensions: Dimensions;
  shippingClass: ShippingClass;
};
type ChargeEvidence = { key: string; amountRials: bigint };
type PromotionEvidence = {
  promotionId: string;
  promotionVersion: number;
  couponId: string | null;
  tradeOnly: boolean;
  itemDiscountRials: bigint;
  shippingDiscountRials: bigint;
  allocations: readonly { variantId: string; amountRials: bigint }[];
};
type RateEvidence = {
  tariffStartsAt: Date;
  tariffEndsAt: Date;
} & (
  | { kind: 'MANUAL' }
  | { kind: 'PROVIDER'; providerCode: string; providerReferenceHash: string; providerExpiresAt: Date }
);
export type ShippingQuoteEvidence = {
  customerId: string;
  cartId: string;
  cartVersion: number;
  addressHash: string;
  methodCode: string;
  /** All are immutable server-selected configuration/price-policy revision identifiers. */
  revisions: {
    methodPolicy: string;
    tariff: string;
    packaging: string;
    carrier: string;
    pricing: string;
  };
  geography: { revision: number; snapshotSha256: string; origin: Location; destination: Location };
  skuLines: readonly ShippingSkuEvidence[];
  parcel: {
    count: 1;
    packageCode: string;
    outer: Dimensions;
    tareGrams: bigint;
    actualGrams: bigint;
    volumetricGrams: bigint | null;
    chargeableGrams: bigint;
    classes: readonly ShippingClass[];
  };
  rate: RateEvidence;
  financial: {
    subtotalRials: bigint;
    maxShippingRials: bigint;
    grossShippingRials: bigint;
    itemDiscountRials: bigint;
    shippingDiscountRials: bigint;
    totalDiscountRials: bigint;
    netShippingRials: bigint;
    grandTotalRials: bigint;
    charges: readonly ChargeEvidence[];
    promotions: readonly PromotionEvidence[];
  };
};
export type ShippingEvidenceResult =
  | { ok: true; fingerprint: string; expiresAt: Date }
  | { ok: false; reason: 'INVALID_EVIDENCE' | 'DUPLICATE_EVIDENCE' | 'UNKNOWN_MEASUREMENTS' |
      'INVALID_TIME' | 'NOT_EFFECTIVE' | 'EXPIRED' | 'FINANCIAL_MISMATCH' | 'NUMERIC_LIMIT_EXCEEDED' };

const TTL_MS = 15 * 60 * 1000;
const MAX_INT64 = 9223372036854775807n;
const MAX_PROMOTIONS = 100;
const MAX_CHARGES = 32;
const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const GEO_ID = /^[A-Za-z0-9_-]{1,40}$/u;
const METHOD = /^[a-z][a-z0-9-]{0,63}$/u;
const REVISION = /^[A-Za-z0-9._:-]{1,100}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const ADDITIONAL_COST_KEY = /^ADDITIONAL:[A-Z0-9_-]{1,48}$/u;
const CLASSES: ReadonlySet<ShippingClass> = new Set(['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY']);
type FailureReason = Extract<ShippingEvidenceResult, { ok: false }>['reason'];
const fail = (reason: FailureReason): ShippingEvidenceResult => ({ ok: false, reason });
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const boundedInt = (value: unknown, min: number, max = 2147483647): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const exactInteger = (value: unknown, minimum = 0n): value is bigint =>
  typeof value === 'bigint' && value >= minimum && value <= MAX_INT64;
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const safeLabel = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value.length <= 128 && value.trim() === value && !/\p{Cc}/u.test(value);

/** Explicit serialization ignores no unknown fields, avoiding silently unbound evidence. */
function hasExactKeys(value: unknown, keys: readonly string[]): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function isLocation(value: Location): boolean {
  return hasExactKeys(value, ['provinceId', 'cityId']) && matches(value.provinceId, GEO_ID) && matches(value.cityId, GEO_ID);
}
function isDimensions(value: Dimensions): boolean {
  return hasExactKeys(value, ['lengthMm', 'widthMm', 'heightMm']) &&
    boundedInt(value.lengthMm, 1, Number.MAX_SAFE_INTEGER) &&
    boundedInt(value.widthMm, 1, Number.MAX_SAFE_INTEGER) &&
    boundedInt(value.heightMm, 1, Number.MAX_SAFE_INTEGER);
}
function chargeKey(value: unknown): boolean {
  return value === 'CARRIER_RATE' || value === 'PACKAGING' || value === 'INSURANCE' ||
    (matches(value, ADDITIONAL_COST_KEY) && !['ADDITIONAL:CARRIER_RATE', 'ADDITIONAL:PACKAGING', 'ADDITIONAL:INSURANCE'].includes(value));
}
function dimensionTuple(value: Dimensions): [number, number, number] {
  return [value.lengthMm, value.widthMm, value.heightMm];
}
function locationTuple(value: Location): [string, string] { return [value.provinceId, value.cityId]; }

/** Check time against the stored issue instant, never restart TTL on revalidation. */
export function fingerprintShippingQuoteEvidence(
  evidence: ShippingQuoteEvidence,
  issuedAt: Date,
  checkAt: Date,
): ShippingEvidenceResult {
  if (!validDate(issuedAt) || !validDate(checkAt) || checkAt < issuedAt) return fail('INVALID_TIME');
  if (!hasExactKeys(evidence, ['customerId', 'cartId', 'cartVersion', 'addressHash', 'methodCode',
    'revisions', 'geography', 'skuLines', 'parcel', 'rate', 'financial']) ||
      !matches(evidence.customerId, ID) || !matches(evidence.cartId, ID) ||
      !boundedInt(evidence.cartVersion, 1) || !matches(evidence.addressHash, HASH) ||
      !matches(evidence.methodCode, METHOD)) return fail('INVALID_EVIDENCE');
  const { revisions, geography, parcel, rate, financial } = evidence;
  if (!hasExactKeys(revisions, ['methodPolicy', 'tariff', 'packaging', 'carrier', 'pricing']) ||
      !Object.values(revisions).every(value => matches(value, REVISION)) ||
      !hasExactKeys(geography, ['revision', 'snapshotSha256', 'origin', 'destination']) || !boundedInt(geography.revision, 1) ||
      !matches(geography.snapshotSha256, HASH) ||
      !isLocation(geography.origin) || !isLocation(geography.destination) ||
      !Array.isArray(evidence.skuLines) || !evidence.skuLines.length || evidence.skuLines.length > MAX_CART_LINES) {
    return fail('INVALID_EVIDENCE');
  }

  if (!rate || (rate.kind !== 'MANUAL' && rate.kind !== 'PROVIDER') ||
      !hasExactKeys(rate, rate.kind === 'MANUAL' ? ['kind', 'tariffStartsAt', 'tariffEndsAt'] :
        ['kind', 'tariffStartsAt', 'tariffEndsAt', 'providerCode', 'providerReferenceHash', 'providerExpiresAt']) ||
      !validDate(rate.tariffStartsAt) || !validDate(rate.tariffEndsAt) || rate.tariffStartsAt >= rate.tariffEndsAt ||
      (rate.kind === 'PROVIDER' && (!matches(rate.providerCode, METHOD) || !matches(rate.providerReferenceHash, HASH) ||
        !validDate(rate.providerExpiresAt)))) return fail('INVALID_EVIDENCE');
  if (issuedAt < rate.tariffStartsAt) return fail('NOT_EFFECTIVE');
  // Date maximum is bounded by the JS Date model; do not extend beyond its range.
  const ttl = new Date(issuedAt.getTime() + TTL_MS);
  if (!validDate(ttl)) return fail('INVALID_TIME');
  const expiresAt = new Date(Math.min(ttl.getTime(), rate.tariffEndsAt.getTime(),
    rate.kind === 'PROVIDER' ? rate.providerExpiresAt.getTime() : ttl.getTime()));
  if (expiresAt <= issuedAt || checkAt >= expiresAt) return fail('EXPIRED');

  const variantIds = new Set<string>();
  const skuIds = new Set<string>();
  const grossByVariant = new Map<string, bigint>();
  const classes = new Set<ShippingClass>();
  let subtotal = 0n;
  let unitMass = 0n;
  const skuLines: ShippingSkuEvidence[] = [];
  for (const line of evidence.skuLines) {
    if (!hasExactKeys(line, ['variantId', 'sku', 'variantVersion', 'quantity', 'unitPriceRials',
      'measurementStatus', 'measuredAt', 'unitWeightGrams', 'dimensions', 'shippingClass']) ||
        !matches(line.variantId, ID) || !safeLabel(line.sku) || !boundedInt(line.variantVersion, 1) ||
        !boundedInt(line.quantity, 1, MAX_CART_QUANTITY) || !exactInteger(line.unitPriceRials)) return fail('INVALID_EVIDENCE');
    if (variantIds.has(line.variantId) || skuIds.has(line.sku)) return fail('DUPLICATE_EVIDENCE');
    if (line.measurementStatus !== 'VERIFIED' || !validDate(line.measuredAt) || line.measuredAt > issuedAt ||
        !exactInteger(line.unitWeightGrams, 1n) || !isDimensions(line.dimensions) ||
        !CLASSES.has(line.shippingClass)) return fail('UNKNOWN_MEASUREMENTS');
    variantIds.add(line.variantId);
    skuIds.add(line.sku);
    classes.add(line.shippingClass);
    const gross = line.unitPriceRials * BigInt(line.quantity);
    grossByVariant.set(line.variantId, gross);
    subtotal += gross;
    unitMass += line.unitWeightGrams * BigInt(line.quantity);
    if (subtotal > MAX_INT64 || unitMass > MAX_INT64) return fail('NUMERIC_LIMIT_EXCEEDED');
    skuLines.push(line);
  }

  if (!hasExactKeys(parcel, ['count', 'packageCode', 'outer', 'tareGrams', 'actualGrams',
      'volumetricGrams', 'chargeableGrams', 'classes']) || parcel.count !== 1 ||
      !safeLabel(parcel.packageCode) || !isDimensions(parcel.outer) || !exactInteger(parcel.tareGrams, 1n) ||
      !exactInteger(parcel.actualGrams, 1n) || !exactInteger(parcel.chargeableGrams, 1n) ||
      (parcel.volumetricGrams !== null && !exactInteger(parcel.volumetricGrams, 1n)) ||
      !Array.isArray(parcel.classes) || parcel.classes.length === 0 || parcel.classes.length > CLASSES.size ||
      parcel.classes.some(c => !classes.has(c)) || new Set(parcel.classes).size !== parcel.classes.length ||
      parcel.classes.length !== classes.size) return fail('INVALID_EVIDENCE');
  if (unitMass + parcel.tareGrams > MAX_INT64) return fail('NUMERIC_LIMIT_EXCEEDED');
  if (parcel.actualGrams !== unitMass + parcel.tareGrams || parcel.chargeableGrams < parcel.actualGrams ||
      (parcel.volumetricGrams !== null && parcel.chargeableGrams < parcel.volumetricGrams)) return fail('INVALID_EVIDENCE');

  if (!hasExactKeys(financial, ['subtotalRials', 'maxShippingRials', 'grossShippingRials', 'itemDiscountRials',
      'shippingDiscountRials', 'totalDiscountRials', 'netShippingRials', 'grandTotalRials', 'charges', 'promotions']) ||
      !exactInteger(financial.subtotalRials) || !exactInteger(financial.maxShippingRials, 1n) ||
      !exactInteger(financial.grossShippingRials, 1n) || !exactInteger(financial.itemDiscountRials) ||
      !exactInteger(financial.shippingDiscountRials) || !exactInteger(financial.totalDiscountRials) ||
      !exactInteger(financial.netShippingRials) || !exactInteger(financial.grandTotalRials) ||
      !Array.isArray(financial.charges) || !financial.charges.length || financial.charges.length > MAX_CHARGES ||
      !Array.isArray(financial.promotions) || financial.promotions.length > MAX_PROMOTIONS) return fail('INVALID_EVIDENCE');

  const chargeKeys = new Set<string>();
  let grossShipping = 0n;
  const charges: ChargeEvidence[] = [];
  for (const charge of financial.charges) {
    if (!hasExactKeys(charge, ['key', 'amountRials']) || !chargeKey(charge.key) ||
        !exactInteger(charge.amountRials, 1n)) return fail('INVALID_EVIDENCE');
    if (chargeKeys.has(charge.key)) return fail('DUPLICATE_EVIDENCE');
    chargeKeys.add(charge.key);
    grossShipping += charge.amountRials;
    if (grossShipping > MAX_INT64) return fail('NUMERIC_LIMIT_EXCEEDED');
    charges.push(charge);
  }
  if (!chargeKeys.has('CARRIER_RATE') || subtotal !== financial.subtotalRials ||
      grossShipping !== financial.grossShippingRials || grossShipping > financial.maxShippingRials) return fail('FINANCIAL_MISMATCH');

  const promotionIds = new Set<string>();
  const couponIds = new Set<string>();
  const discountByVariant = new Map<string, bigint>();
  const promotions: PromotionEvidence[] = [];
  let itemDiscount = 0n;
  let shippingDiscount = 0n;
  for (const promotion of financial.promotions) {
    if (!hasExactKeys(promotion, ['promotionId', 'promotionVersion', 'couponId', 'tradeOnly',
      'itemDiscountRials', 'shippingDiscountRials', 'allocations']) ||
        !matches(promotion.promotionId, ID) || !boundedInt(promotion.promotionVersion, 1) ||
        (promotion.couponId !== null && !matches(promotion.couponId, ID)) ||
        typeof promotion.tradeOnly !== 'boolean' || !exactInteger(promotion.itemDiscountRials) ||
        !exactInteger(promotion.shippingDiscountRials) || !Array.isArray(promotion.allocations) ||
        promotion.allocations.length > skuLines.length ||
        (promotion.itemDiscountRials === 0n && promotion.shippingDiscountRials === 0n)) return fail('INVALID_EVIDENCE');
    if (promotionIds.has(promotion.promotionId) ||
        (promotion.couponId !== null && couponIds.has(promotion.couponId))) return fail('DUPLICATE_EVIDENCE');
    promotionIds.add(promotion.promotionId);
    if (promotion.couponId !== null) couponIds.add(promotion.couponId);
    const allocatedVariants = new Set<string>();
    let allocationTotal = 0n;
    for (const allocation of promotion.allocations) {
      if (!hasExactKeys(allocation, ['variantId', 'amountRials']) || !matches(allocation.variantId, ID) ||
          !grossByVariant.has(allocation.variantId) || !exactInteger(allocation.amountRials, 1n)) return fail('INVALID_EVIDENCE');
      if (allocatedVariants.has(allocation.variantId)) return fail('DUPLICATE_EVIDENCE');
      allocatedVariants.add(allocation.variantId);
      allocationTotal += allocation.amountRials;
      const accumulated = (discountByVariant.get(allocation.variantId) ?? 0n) + allocation.amountRials;
      if (accumulated > grossByVariant.get(allocation.variantId)!) return fail('FINANCIAL_MISMATCH');
      discountByVariant.set(allocation.variantId, accumulated);
    }
    if (allocationTotal !== promotion.itemDiscountRials) return fail('FINANCIAL_MISMATCH');
    itemDiscount += promotion.itemDiscountRials;
    shippingDiscount += promotion.shippingDiscountRials;
    if (itemDiscount > subtotal || shippingDiscount > grossShipping) return fail('FINANCIAL_MISMATCH');
    promotions.push(promotion);
  }
  const totalDiscount = itemDiscount + shippingDiscount;
  const netShipping = grossShipping - shippingDiscount;
  const grandTotal = subtotal - itemDiscount + netShipping;
  if (totalDiscount > MAX_INT64 || grandTotal > MAX_INT64) return fail('NUMERIC_LIMIT_EXCEEDED');
  if (itemDiscount !== financial.itemDiscountRials || shippingDiscount !== financial.shippingDiscountRials ||
      totalDiscount !== financial.totalDiscountRials || netShipping !== financial.netShippingRials ||
      grandTotal !== financial.grandTotalRials) return fail('FINANCIAL_MISMATCH');

  // Canonical arrays have explicit order and field semantics. Never serialize
  // arbitrary input or raw addresses/contact fields. Exact BigInt values are
  // decimal strings, so JSON cannot lose integer precision.
  const canonical = [
    'shipping-evidence-v1', evidence.customerId, evidence.cartId, evidence.cartVersion, evidence.addressHash, evidence.methodCode,
    [revisions.methodPolicy, revisions.tariff, revisions.packaging, revisions.carrier, revisions.pricing],
    [geography.revision, geography.snapshotSha256, locationTuple(geography.origin), locationTuple(geography.destination)],
    issuedAt.toISOString(), expiresAt.toISOString(),
    [rate.kind, rate.tariffStartsAt.toISOString(), rate.tariffEndsAt.toISOString(),
      ...(rate.kind === 'PROVIDER' ? [rate.providerCode, rate.providerReferenceHash, rate.providerExpiresAt.toISOString()] : [])],
    skuLines.sort((a, b) => compareText(a.variantId, b.variantId)).map(line => [
      line.variantId, line.sku, line.variantVersion, line.quantity, line.unitPriceRials.toString(),
      line.measurementStatus, line.measuredAt.toISOString(), line.unitWeightGrams.toString(), dimensionTuple(line.dimensions), line.shippingClass,
    ]),
    [parcel.count, parcel.packageCode, dimensionTuple(parcel.outer), parcel.tareGrams.toString(), parcel.actualGrams.toString(),
      parcel.volumetricGrams?.toString() ?? null, parcel.chargeableGrams.toString(), [...classes].sort(compareText)],
    [subtotal.toString(), financial.maxShippingRials.toString(), grossShipping.toString(), itemDiscount.toString(),
      shippingDiscount.toString(), totalDiscount.toString(), netShipping.toString(), grandTotal.toString(),
      charges.sort((a, b) => compareText(a.key, b.key)).map(charge => [charge.key, charge.amountRials.toString()]),
      promotions.sort((a, b) => compareText(a.promotionId, b.promotionId)).map(promotion => [
        promotion.promotionId, promotion.promotionVersion, promotion.couponId, promotion.tradeOnly,
        promotion.itemDiscountRials.toString(), promotion.shippingDiscountRials.toString(),
        [...promotion.allocations].sort((a, b) => compareText(a.variantId, b.variantId))
          .map(allocation => [allocation.variantId, allocation.amountRials.toString()]),
      ]),
    ],
  ];
  return {
    ok: true, fingerprint: createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex'),
    expiresAt: new Date(expiresAt),
  };
}
