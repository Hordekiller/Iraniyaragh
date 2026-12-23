/**
 * Internal manual dynamic-rate candidate. No route, carrier IO, or fallback to
 * a configured fixed amount. All data must come from one server DB snapshot.
 * Factory/prepacked, non-PIECE, and non-STANDARD goods are not supported yet.
 */
import type { Prisma, ShippingMethod } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import type { PricedCartRow } from './cart-view';
import { chargeableParcelWeight } from './chargeable-parcel-weight';
import { planRectangularPacking, type PackingSku, type Packaging } from './rectangular-packing';
import { calculateManualShippingTariff, type ManualShippingTariff, type ManualTariffContext, type ManualZoneRate, type TariffCostKey } from './manual-shipping-tariff';

type Destination = ManualTariffContext['destination'];
type CandidateTariff = Prisma.ShippingTariffRevisionGetPayload<{ include: {
  packageRevision: { include: { command: true } };
  zones: { include: { destinations: true; tiers: true } };
  charges: true;
  reviewResult: { include: { draft: true } };
} }>;
type Variant = PricedCartRow['items'][number]['variant'];
const HASH = /^[a-f0-9]{64}$/u;
const METHOD = /^[a-z][a-z0-9-]{0,63}$/u;
const ID = /^[A-Za-z0-9_-]{1,40}$/u;
const MAX_CANDIDATES = 64;
const MAX_SEARCH_STEPS = 25_000;
const MAX_DIMENSION = 2147483647;

export type DynamicShippingConfig =
  | { state: 'OFF' }
  | { state: 'INVALID' }
  | { state: 'ON'; methodCode: string; origin: Destination; commercialPolicyRevision: string; approvedTariffRevisionIds: readonly string[] };

/** This server-only configuration is OFF by default and never accepts request fields. */
export function readDynamicShippingConfig(env: Readonly<Record<string, string | undefined>> = process.env): DynamicShippingConfig {
  if (env.SHIPPING_V2_DYNAMIC_ENABLED !== 'true') return { state: 'OFF' };
  const methodCode = env.SHIPPING_V2_DYNAMIC_METHOD_CODE;
  const provinceId = env.SHIPPING_V2_ORIGIN_PROVINCE_ID;
  const cityId = env.SHIPPING_V2_ORIGIN_CITY_ID;
  const commercialPolicyRevision = env.SHIPPING_V2_COMMERCIAL_POLICY_REVISION;
  const approvedTariffRevisionIds = env.SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS?.split(',');
  if (!commercialPolicyRevision || !/^[A-Za-z0-9._:-]{1,100}$/u.test(commercialPolicyRevision) ||
      !approvedTariffRevisionIds?.length || approvedTariffRevisionIds.length > MAX_CANDIDATES ||
      approvedTariffRevisionIds.some(id => !ID.test(id)) || new Set(approvedTariffRevisionIds).size !== approvedTariffRevisionIds.length ||
      !methodCode || !METHOD.test(methodCode) || methodCode === 'pickup' || !provinceId || !ID.test(provinceId) || !cityId || !ID.test(cityId)) {
    return { state: 'INVALID' };
  }
  return { state: 'ON', methodCode, origin: { provinceId, cityId }, commercialPolicyRevision, approvedTariffRevisionIds };
}

/** Legacy consumers must not receive a fixed fallback for the designated method. */
export function dynamicMethodBlocksLegacy(config: DynamicShippingConfig, code: string): boolean {
  return config.state === 'INVALID' || (config.state === 'ON' && config.methodCode === code);
}

function positive(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value > 0 && value <= MAX_DIMENSION;
}
function measured(date: Date | null, now: Date): date is Date {
  return date instanceof Date && Number.isFinite(date.getTime()) && date <= now;
}

export function packingInputForVariant(variant: Variant, quantity: number, now: Date): PackingSku | null {
  // A factory count may represent a prepacked stock unit. Until the dedicated
  // factory-aware packing proof exists, even a known count blocks this slice.
  if (variant.inventoryUnit !== 'PIECE' || variant.factoryPackUnits !== null || variant.cartonUnits !== null ||
      variant.shippingClass !== 'STANDARD' || !measured(variant.logisticsMeasuredAt, now) ||
      !measured(variant.packingMeasuredAt, now) || variant.packingMeasuredAt < variant.logisticsMeasuredAt ||
      !positive(variant.weightGrams) || !positive(variant.lengthMm) || !positive(variant.widthMm) || !positive(variant.heightMm) ||
      !variant.packingOrientation || !variant.packingStacking ||
      (variant.packingMixing !== 'DEDICATED' && (variant.packingMixing !== 'SAME_GROUP' || !variant.packingCompatibilityGroup))) return null;
  return { sku: variant.sku, quantity, measurementStatus: 'VERIFIED', unitWeightGrams: variant.weightGrams,
    dimensions: { lengthMm: variant.lengthMm, widthMm: variant.widthMm, heightMm: variant.heightMm },
    shippingClass: 'STANDARD', orientation: variant.packingOrientation, stacking: variant.packingStacking,
    mixing: variant.packingMixing === 'DEDICATED' ? { kind: 'DEDICATED' } : { kind: 'SAME_GROUP', group: variant.packingCompatibilityGroup! } };
}

type Geography = { version: number; sha256: string; validOrigin: boolean; validDestination: boolean };
export type DynamicRateCandidate = {
  tariff: CandidateTariff;
  geography: Geography;
  parcel: Extract<ReturnType<typeof planRectangularPacking>, { ok: true }>['parcels'][number];
  weight: ReturnType<typeof chargeableParcelWeight>;
  rate: Extract<ReturnType<typeof calculateManualShippingTariff>, { ok: true }>;
};
type Outcome = { ok: true; candidate: DynamicRateCandidate } | { ok: false; reason: 'UNSUPPORTED_CART' | 'UNAVAILABLE' | 'SEARCH_LIMIT' };

function evaluateCandidate(row: CandidateTariff, geography: Geography, latestPackageId: string, method: ShippingMethod,
  skus: PackingSku[], config: Extract<DynamicShippingConfig, { state: 'ON' }>, destination: Destination,
  now: Date, searchSteps: number): { candidate?: DynamicRateCandidate; searched: number } {
  const pkg = row.packageRevision;
  const review = row.reviewResult;
  if (!config.approvedTariffRevisionIds.includes(row.id) || !review || review.decision !== 'APPROVED' ||
      review.resultRevisionId !== row.id || review.sourceRevisionId !== review.draftRevisionId ||
      review.draft.id !== review.draftRevisionId || review.draft.status !== 'DRAFT' ||
      !review.draft.commandKeyHash || !HASH.test(review.draft.commandKeyHash) ||
      !review.draft.commandFingerprint || !HASH.test(review.draft.commandFingerprint) || review.draft.approvalReference !== null ||
      review.actorId === review.draft.actorId || review.actorId !== row.actorId ||
      review.commercialPolicyRevision !== config.commercialPolicyRevision || review.authorityReference !== row.approvalReference ||
      !HASH.test(review.reviewEvidenceSha256) || review.authorityExpiresAt <= now) return { searched: 0 };
  const effectiveEnd = row.endsAt < review.authorityExpiresAt ? row.endsAt : review.authorityExpiresAt;
  if (row.status !== 'APPROVED' || !row.approvalReference || row.shippingMethodId !== method.id ||
      row.shippingMethodPolicyRevision !== method.policyRevision || row.originProvinceId !== config.origin.provinceId ||
      row.originCityId !== config.origin.cityId || row.geographyVersion !== geography.version ||
      row.geographySnapshotSha256 !== geography.sha256 ||
      pkg.id !== latestPackageId || pkg.code !== row.packageCode ||
      pkg.status !== 'APPROVED' || !measured(pkg.measuredAt, now) || pkg.costRial === null ||
      pkg.costRial < 0n || !pkg.command?.costEvidenceReference || pkg.command.actorId !== pkg.actorId ||
      !row.allowedClasses.includes('STANDARD') || row.startsAt > now || row.endsAt <= now) return { searched: 0 };

  // Cost must be explicitly accounted for. No double-counting, guessed markup
  // or free packaging fallback when the measured packaging expense is unknown.
  const packagingCharge = row.charges.find(charge => charge.key === 'PACKAGING');
  if (pkg.costRial > 0n && !packagingCharge) return { searched: 0 };
  if (packagingCharge?.treatment === 'SEPARATE' && packagingCharge.amountRial !== pkg.costRial) return { searched: 0 };
  if (row.charges.some(c => c.treatment === 'CARRIER_INCLUDED' ? c.amountRial !== null : c.amountRial === null || c.amountRial <= 0n)) return { searched: 0 };

  const zoneRates: ManualZoneRate[] = [];
  for (const zone of row.zones) {
    const body = { zoneId: zone.code,
      destinations: zone.destinations.map(d => ({ provinceId: d.provinceId, cityId: d.cityId })),
      tiers: [...zone.tiers].sort((a, b) => a.upperInclusiveGrams < b.upperInclusiveGrams ? -1 : a.upperInclusiveGrams > b.upperInclusiveGrams ? 1 : 0)
        .map(t => ({ upperInclusiveGrams: t.upperInclusiveGrams, rateRials: t.rateRial })) };
    if (zone.formula === 'TIER_TOTAL' && zone.baseRateRial === null) zoneRates.push({ ...body, formula: 'TIER_TOTAL' });
    else if (zone.formula === 'BASE_PLUS_TIER' && zone.baseRateRial !== null) zoneRates.push({ ...body, formula: 'BASE_PLUS_TIER', baseRateRials: zone.baseRateRial });
    else return { searched: 0 };
  }
  if (!zoneRates.some(zone => zone.destinations.some(d => d.provinceId === destination.provinceId && d.cityId === destination.cityId))) return { searched: 0 };
  const outer = { lengthMm: pkg.outerLengthMm, widthMm: pkg.outerWidthMm, heightMm: pkg.outerHeightMm };
  const maxOuterDimensions = { lengthMm: row.maxOuterLengthMm, widthMm: row.maxOuterWidthMm, heightMm: row.maxOuterHeightMm };
  const boundedGross = row.maxGrossWeightGrams < BigInt(pkg.maxGrossWeightGrams) ? row.maxGrossWeightGrams : BigInt(pkg.maxGrossWeightGrams);
  if (boundedGross <= 0n || boundedGross > BigInt(Number.MAX_SAFE_INTEGER)) return { searched: 0 };
  const packaging: Packaging = {
    code: pkg.code, inner: { lengthMm: pkg.innerLengthMm, widthMm: pkg.innerWidthMm, heightMm: pkg.innerHeightMm },
    outer, tareGrams: pkg.emptyWeightGrams, maxGrossWeightGrams: pkg.maxGrossWeightGrams,
    allowedClasses: pkg.allowedClasses, protectsFragile: pkg.protectsFragile,
  };
  const packed = planRectangularPacking(skus, [packaging], { allowedClasses: row.allowedClasses,
    maxOuterDimensions, maxGrossWeightGrams: Number(boundedGross), maxUnits: 500, maxParcels: 1,
    maxSearchSteps: searchSteps, mode: 'SINGLE_PARCEL_ONLY' });
  if (!packed.ok || packed.parcels.length !== 1 || packed.requiresMultiParcelFulfillment) return { searched: packed.searchedSteps };
  const parcel = packed.parcels[0];
  const basis = row.ratingBasis === 'ACTUAL_ONLY' && row.volumetricDivisorCm3PerKg === null
    ? { ratingBasis: 'ACTUAL_ONLY' as const, volumetricDivisorCm3PerKg: null }
    : row.ratingBasis === 'MAX_ACTUAL_VOLUMETRIC' && positive(row.volumetricDivisorCm3PerKg)
      ? { ratingBasis: 'MAX_ACTUAL_VOLUMETRIC' as const, volumetricDivisorCm3PerKg: row.volumetricDivisorCm3PerKg } : null;
  if (!basis || row.billingRounding !== 'CEIL_TO_INCREMENT' || !positive(row.billingIncrementGrams)) return { searched: packed.searchedSteps };
  const weight = chargeableParcelWeight({ ...parcel.outer, weightGrams: Number(parcel.grossWeightGrams) },
    { ...basis, billingRounding: 'CEIL_TO_INCREMENT', billingIncrementGrams: row.billingIncrementGrams });
  const policy: ManualShippingTariff = {
    methodCode: method.code, revision: row.id, approvalReference: row.approvalReference,
    geographyRevision: geography.version, startsAt: row.startsAt, endsAt: effectiveEnd,
    origin: config.origin, packageCode: pkg.code, allowedClasses: row.allowedClasses,
    maxOuterDimensions, maxGrossWeightGrams: row.maxGrossWeightGrams, minChargeableWeightGrams: row.minChargeableWeightGrams,
    maxChargeableWeightGrams: row.maxChargeableWeightGrams, maxQuoteAmountRials: row.maxQuoteAmountRial, zones: zoneRates,
    carrierIncludedCosts: row.charges.filter(c => c.treatment === 'CARRIER_INCLUDED').map(c => c.key as TariffCostKey),
    separateCharges: row.charges.filter(c => c.treatment === 'SEPARATE').map(c => ({ key: c.key as TariffCostKey, amountRials: c.amountRial!, approvalReference: c.approvalReference })),
  };
  const rate = calculateManualShippingTariff(policy, {
    methodCode: method.code, expectedRevision: row.id, geographyRevision: geography.version,
    now, origin: config.origin, destination, parcelCount: 1,
    parcel: { packageCode: pkg.code, outer: parcel.outer, actualWeightGrams: weight.actualGrams,
      chargeableWeightGrams: weight.chargeableGrams, classes: ['STANDARD'] },
  });
  return { searched: packed.searchedSteps, ...(rate.ok ? { candidate: { tariff: row, geography, parcel, weight, rate } } : {}) };
}

/** Read one exact current family head per package, then validate latest package
 * revision, current geography hash, and tariff money/physical constraints.
 * A draft/retired/stale latest revision never allows a fallback to older rows.
 */
export async function calculateDynamicManualRate(tx: Prisma.TransactionClient, configuration: DynamicShippingConfig,
  method: ShippingMethod, cart: PricedCartRow, address: CheckoutAddress, now: Date): Promise<Outcome> {
  if (configuration.state !== 'ON' || configuration.methodCode !== method.code || !method.isActive || !address.destination) {
    return { ok: false, reason: 'UNAVAILABLE' };
  }
  const skus = cart.items.map(item => packingInputForVariant(item.variant, item.quantity, now));
  if (!skus.length || skus.some(sku => !sku) || cart.items.some(item => !item.variant.isActive || item.variant.status !== 'ACTIVE' || item.variant.product.status !== 'ACTIVE')) {
    return { ok: false, reason: 'UNSUPPORTED_CART' };
  }
  const { origin } = configuration;
  const destination = address.destination;
  // Same authoritative expression used by the sealed tariff writer.
  const geography = (await tx.$queryRaw<Geography[]>`
    SELECT "version", encode(sha256(convert_to(jsonb_build_array("sourceUrl","provinces")::text,'UTF8')),'hex') AS sha256,
      shipping_tariff_has_location("provinces",${origin.provinceId},${origin.cityId}) AS "validOrigin",
      shipping_tariff_has_location("provinces",${destination.provinceId},${destination.cityId}) AS "validDestination"
    FROM "DeliveryGeographyRevision" ORDER BY "version" DESC LIMIT 1`)[0];
  if (!geography || geography.version !== destination.version || !HASH.test(geography.sha256) ||
      !geography.validOrigin || !geography.validDestination) return { ok: false, reason: 'UNAVAILABLE' };
  const heads = await tx.$queryRaw<{id: string}[]>`
    SELECT DISTINCT ON ("packageCode") id FROM "ShippingTariffRevision"
      WHERE "shippingMethodId"=${method.id} AND "originProvinceId"=${origin.provinceId} AND "originCityId"=${origin.cityId}
      ORDER BY "packageCode","revision" DESC LIMIT ${MAX_CANDIDATES + 1}`;
  if (!heads.length) return { ok: false, reason: 'UNAVAILABLE' };
  if (heads.length > MAX_CANDIDATES) return { ok: false, reason: 'SEARCH_LIMIT' };
  const rows = await tx.shippingTariffRevision.findMany({ where: { id: { in: heads.map(h => h.id) } },
    include: { packageRevision: { include: { command: true } }, zones: { include: { destinations: true, tiers: true } }, charges: true, reviewResult: { include: { draft: true } } },
    orderBy: { packageCode: 'asc' } });
  if (rows.length !== heads.length) return { ok: false, reason: 'UNAVAILABLE' };
  // Every row is read from the current transaction. The unique revisions and
  // family head lookup make concurrent changes fail on revalidation.
  let remaining = MAX_SEARCH_STEPS;
  let best: DynamicRateCandidate | undefined;
  for (const row of rows) {
    const latestPackage = await tx.shippingPackageRevision.findFirst({ where: { code: row.packageCode }, orderBy: { revision: 'desc' }, select: { id: true } });
    if (!latestPackage) continue;
    if (remaining <= 0) return { ok: false, reason: 'SEARCH_LIMIT' };
    const result = evaluateCandidate(row, geography, latestPackage.id, method, skus as PackingSku[], configuration, destination, now, remaining);
    remaining -= result.searched;
    // A budget exhausted while testing a candidate is not a valid proof of
    // optimal rate selection. Fail closed instead of silently skipping it.
    if (remaining <= 0) return { ok: false, reason: 'SEARCH_LIMIT' };
    if (result.candidate && (!best || result.candidate.rate.amountRials < best.rate.amountRials)) best = result.candidate;
  }
  return best ? { ok: true, candidate: best } : { ok: false, reason: 'UNAVAILABLE' };
}
