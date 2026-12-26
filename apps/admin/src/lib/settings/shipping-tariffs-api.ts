import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export const TARIFF_READ = 'shipping.tariffs.read';
export const TARIFF_MANAGE = 'shipping.tariffs.manage';
export const TARIFF_CLASSES = ['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'FREIGHT_ONLY'] as const;
export type TariffClass = typeof TARIFF_CLASSES[number];
export type TariffFamily = { methodCode: string; packageCode: string; originProvinceId: string; originCityId: string };
export type TariffCursor = { afterPackageCode: string; afterOriginProvinceId: string; afterOriginCityId: string };
export type TariffRules = {
  startsAt: string; endsAt: string; allowedClasses: TariffClass[];
  maxOuterLengthMm: number; maxOuterWidthMm: number; maxOuterHeightMm: number;
  maxGrossWeightGrams: string; minChargeableWeightGrams: string; maxChargeableWeightGrams: string; maxQuoteAmountRial: string;
  ratingBasis: 'ACTUAL_ONLY' | 'MAX_ACTUAL_VOLUMETRIC'; volumetricDivisorCm3PerKg: number | null; billingIncrementGrams: number;
};
export type TariffZone = {
  code: string; formula: 'TIER_TOTAL' | 'BASE_PLUS_TIER'; baseRateRial: string | null;
  destinations: { provinceId: string; cityId: string }[];
  tiers: { upperInclusiveGrams: string; rateRial: string }[];
};
export type TariffCharge = { key: string; treatment: 'CARRIER_INCLUDED' | 'SEPARATE'; amountRial: string | null; approvalReference: string };
export type TariffSummary = Omit<TariffFamily, 'methodCode'> & TariffRules & {
  id: string; shippingMethodId: string; shippingMethodPolicyRevision: string; packageRevisionId: string;
  geographyVersion: number; geographySnapshotSha256: string; revision: number; status: 'DRAFT' | 'APPROVED' | 'RETIRED';
  billingRounding: 'CEIL_TO_INCREMENT'; createdAt: string; quoteEligible: false;
};
export type TariffDetail = TariffSummary & {
  sourceReference: string; approvalReference: string | null; recordedReason: string; recordedActorId: string;
  zones: TariffZone[]; charges: TariffCharge[];
};
export type TariffReference = TariffFamily & {
  shippingMethodId: string; methodPolicyRevision: string; methodActive: boolean; packageRevisionId: string; packageRevision: number;
  packageStatus: 'DRAFT' | 'APPROVED'; packageLimits: { emptyWeightGrams: number; maxGrossWeightGrams: number; outerLengthMm: number; outerWidthMm: number; outerHeightMm: number; allowedClasses: (TariffClass | 'RESTRICTED')[] };
  geographyVersion: number; geographySnapshotSha256: string; expectedRevision: number | null;
  packageCostProvenance: 'UNAVAILABLE'; approvalAvailable: false; quoteEligible: false;
};
export type TariffDraftInput = TariffFamily & TariffRules & {
  expectedRevision: number | null; expectedMethodPolicyRevision: string; expectedPackageRevisionId: string;
  expectedGeographyVersion: number; expectedGeographySnapshotSha256: string;
  sourceReference: string; reason: string; zones: TariffZone[]; charges: TariffCharge[];
};
const path = '/settings/admin/shipping-tariffs';
export const shippingTariffsApi = {
  async list(methodCode: string, cursor: TariffCursor | null, signal?: AbortSignal) {
    const query = new URLSearchParams({ methodCode, limit: '20', ...cursor });
    return (await apiFetch<{ items: TariffSummary[]; nextCursor: TariffCursor | null }>(`${path}?${query}`, { token: getAccessToken(), signal })).data;
  },
  async detail(id: string, signal?: AbortSignal) {
    return (await apiFetch<{ tariff: TariffDetail }>(`${path}/${encodeURIComponent(id)}`, { token: getAccessToken(), signal })).data.tariff;
  },
  async reference(family: TariffFamily, signal?: AbortSignal) {
    const query = new URLSearchParams(family);
    return (await apiFetch<{ reference: TariffReference }>(`${path}/reference?${query}`, { token: getAccessToken(), signal })).data.reference;
  },
  async draft(input: TariffDraftInput, key: string, signal?: AbortSignal) {
    return (await apiFetch<{ tariff: TariffSummary }>(`${path}/draft`, { token: getAccessToken(), method: 'POST', body: input, headers: { 'Idempotency-Key': key }, signal })).data.tariff;
  },
};
