import { TARIFF_CLASSES, type TariffCharge, type TariffClass, type TariffDraftInput, type TariffFamily, type TariffReference, type TariffRules, type TariffZone } from './shipping-tariffs-api';

const MAX_INT = 2147483647;
const MAX_MONEY = 9223372036854775807n;
export const validMethod = (value: string) => /^[a-z][a-z0-9-]{0,63}$/.test(value);
export const validFamily = (family: TariffFamily) => validMethod(family.methodCode) && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(family.packageCode) &&
  /^[A-Za-z0-9_-]{1,40}$/.test(family.originProvinceId) && /^[A-Za-z0-9_-]{1,40}$/.test(family.originCityId);
export const sameFamily = (a: TariffFamily, b: TariffFamily) => a.methodCode === b.methodCode && a.packageCode === b.packageCode && a.originProvinceId === b.originProvinceId && a.originCityId === b.originCityId;
const fail = (): never => { throw new Error('مقادیر، محدوده‌ها، مستندات و ساختار تعرفه باید کامل و معتبر باشند.'); };
function positiveInt(value: string) {
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > MAX_INT) fail();
  return Number(value);
}
function decimal(value: string, allowZero = false) {
  if (!/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value) > MAX_MONEY || (!allowZero && value === '0')) fail();
  return value;
}
function opaque(value: string, limit: number, pattern?: RegExp) {
  if (!value || value.trim() !== value || value.length > limit || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value) || (pattern && !pattern.test(value))) fail();
  return value;
}
function date(value: string) {
  const d = new Date(value);
  if (!value || !Number.isFinite(d.getTime())) fail();
  return d.toISOString();
}
function unique(values: string[]) { if (new Set(values).size !== values.length) fail(); }
const geo = /^[A-Za-z0-9_-]{1,40}$/;
export const emptyZone = (): ZoneDraft => ({ code: '', formula: '', baseRateRial: '', destinations: [{ provinceId: '', cityId: '' }], tiers: [{ upperInclusiveGrams: '', rateRial: '' }] });
export const emptyCharge = (): ChargeDraft => ({ key: '', treatment: '', amountRial: '', approvalReference: '' });
type ZoneDraft = Omit<TariffZone, 'baseRateRial' | 'formula'> & { baseRateRial: string; formula: TariffZone['formula'] | '' };
type ChargeDraft = Omit<TariffCharge, 'amountRial' | 'treatment'> & { amountRial: string; treatment: TariffCharge['treatment'] | '' };
export type TariffDraft = {
  startsAt: string; endsAt: string; allowedClasses: TariffClass[];
  maxOuterLengthMm: string; maxOuterWidthMm: string; maxOuterHeightMm: string; maxGrossWeightGrams: string;
  minChargeableWeightGrams: string; maxChargeableWeightGrams: string; maxQuoteAmountRial: string;
  ratingBasis: TariffRules['ratingBasis'] | ''; volumetricDivisorCm3PerKg: string; billingIncrementGrams: string;
  zones: ZoneDraft[]; charges: ChargeDraft[]; sourceReference: string; reason: string;
};
export const emptyTariffDraft = (): TariffDraft => ({
  startsAt: '', endsAt: '', allowedClasses: [], maxOuterLengthMm: '', maxOuterWidthMm: '', maxOuterHeightMm: '', maxGrossWeightGrams: '',
  minChargeableWeightGrams: '', maxChargeableWeightGrams: '', maxQuoteAmountRial: '', ratingBasis: '', volumetricDivisorCm3PerKg: '',
  billingIncrementGrams: '', zones: [emptyZone()], charges: [], sourceReference: '', reason: '',
});
export function buildTariffDraft(ref: TariffReference, draft: TariffDraft): TariffDraftInput {
  if (!validFamily(ref) || ref.quoteEligible !== false || ref.approvalAvailable !== false || ref.packageCostProvenance !== 'UNAVAILABLE') fail();
  const startsAt = date(draft.startsAt), endsAt = date(draft.endsAt);
  if (startsAt >= endsAt) fail();
  const allowedClasses = draft.allowedClasses;
  unique(allowedClasses);
  if (!allowedClasses.length || allowedClasses.some(c => !TARIFF_CLASSES.includes(c) || !ref.packageLimits.allowedClasses.includes(c))) fail();
  const maxOuterLengthMm = positiveInt(draft.maxOuterLengthMm), maxOuterWidthMm = positiveInt(draft.maxOuterWidthMm), maxOuterHeightMm = positiveInt(draft.maxOuterHeightMm);
  const maxGrossWeightGrams = decimal(draft.maxGrossWeightGrams), minChargeableWeightGrams = decimal(draft.minChargeableWeightGrams);
  const maxChargeableWeightGrams = decimal(draft.maxChargeableWeightGrams), maxQuoteAmountRial = decimal(draft.maxQuoteAmountRial);
  if (maxOuterLengthMm < ref.packageLimits.outerLengthMm || maxOuterWidthMm < ref.packageLimits.outerWidthMm || maxOuterHeightMm < ref.packageLimits.outerHeightMm ||
    BigInt(maxGrossWeightGrams) <= BigInt(ref.packageLimits.emptyWeightGrams) || BigInt(maxGrossWeightGrams) > BigInt(ref.packageLimits.maxGrossWeightGrams) ||
    BigInt(minChargeableWeightGrams) > BigInt(maxChargeableWeightGrams)) fail();
  const ratingBasis = draft.ratingBasis;
  if (ratingBasis !== 'ACTUAL_ONLY' && ratingBasis !== 'MAX_ACTUAL_VOLUMETRIC') return fail();
  const volumetricDivisorCm3PerKg = ratingBasis === 'ACTUAL_ONLY' ? null : positiveInt(draft.volumetricDivisorCm3PerKg);
  if (draft.charges.length > 64 || draft.charges.filter(c => c.treatment === 'SEPARATE').length > 32 || draft.charges.filter(c => c.treatment === 'CARRIER_INCLUDED').length > 32) fail();
  unique(draft.charges.map(c => c.key));
  const charges = draft.charges.map(c => {
    const key = opaque(c.key, 64, /^(PACKAGING|INSURANCE|ADDITIONAL:[A-Z0-9_-]{1,48})$/);
    if (key === 'ADDITIONAL:PACKAGING' || key === 'ADDITIONAL:INSURANCE') fail();
    if (c.treatment !== 'CARRIER_INCLUDED' && c.treatment !== 'SEPARATE') return fail();
    return { key, treatment: c.treatment, amountRial: c.treatment === 'CARRIER_INCLUDED' ? null : decimal(c.amountRial), approvalReference: opaque(c.approvalReference, 160) };
  });
  const fees = charges.reduce((sum,c) => sum + BigInt(c.amountRial ?? '0'), 0n);
  if (fees > BigInt(maxQuoteAmountRial) || !draft.zones.length || draft.zones.length > 64) fail();
  unique(draft.zones.map(z => z.code));
  const destinations = draft.zones.flatMap(z => z.destinations);
  if (destinations.length > 5000) fail();
  unique(destinations.map(d => JSON.stringify([d.provinceId, d.cityId])));
  const zones = draft.zones.map(z => {
    const code = opaque(z.code, 40, geo);
    if (z.formula !== 'TIER_TOTAL' && z.formula !== 'BASE_PLUS_TIER') return fail();
    const baseRateRial = z.formula === 'TIER_TOTAL' ? null : decimal(z.baseRateRial, true);
    if (!z.destinations.length || !z.tiers.length || z.tiers.length > 100) fail();
    const routes = z.destinations.map(d => ({ provinceId: opaque(d.provinceId, 40, geo), cityId: opaque(d.cityId, 40, geo) }));
    const tiers = z.tiers.map(t => {
      const upperInclusiveGrams = decimal(t.upperInclusiveGrams), rateRial = decimal(t.rateRial, true);
      const carrier = BigInt(baseRateRial ?? '0') + BigInt(rateRial);
      if (BigInt(upperInclusiveGrams) < BigInt(minChargeableWeightGrams) || BigInt(upperInclusiveGrams) > BigInt(maxChargeableWeightGrams) ||
        carrier <= 0n || carrier + fees > BigInt(maxQuoteAmountRial)) fail();
      return { upperInclusiveGrams, rateRial };
    });
    unique(tiers.map(t => t.upperInclusiveGrams));
    if (!tiers.some(t => t.upperInclusiveGrams === maxChargeableWeightGrams)) fail();
    return { code, formula: z.formula, baseRateRial, destinations: routes, tiers };
  });
  return { methodCode: ref.methodCode, packageCode: ref.packageCode, originProvinceId: ref.originProvinceId, originCityId: ref.originCityId,
    expectedRevision: ref.expectedRevision, expectedMethodPolicyRevision: ref.methodPolicyRevision, expectedPackageRevisionId: ref.packageRevisionId,
    expectedGeographyVersion: ref.geographyVersion, expectedGeographySnapshotSha256: ref.geographySnapshotSha256,
    startsAt, endsAt, allowedClasses, maxOuterLengthMm, maxOuterWidthMm, maxOuterHeightMm,
    maxGrossWeightGrams, minChargeableWeightGrams, maxChargeableWeightGrams, maxQuoteAmountRial, ratingBasis, volumetricDivisorCm3PerKg,
    billingIncrementGrams: positiveInt(draft.billingIncrementGrams), zones, charges, sourceReference: opaque(draft.sourceReference, 160), reason: opaque(draft.reason, 500) };
}
