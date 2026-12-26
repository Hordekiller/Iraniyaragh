import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

type Physical = {
  goodsWeightGrams: number; packagingWeightGrams: number; grossWeightGrams: number;
  outerLengthMm: number; outerWidthMm: number; outerHeightMm: number; measuredAt: string;
};
type Expense = { amountRial: string; reference: string; recordedAt: string };
export type MeasurementInput = Physical & {
  expectedRevision: number | null; fulfillmentId: string; shipmentId: string | null;
  weighingReference: string; carrier: string | null; carrierCost: Expense | null;
  packagingCost: Expense | null; reason: string;
};
export type MeasurementSummary = Physical & {
  id: string; orderId: string; fulfillmentId: string; shipmentId: string | null;
  revision: number; packageCount: 1; carrierCostRial: string | null; packagingCostRial: string | null;
  createdAt: string; evidenceStatus: 'STAFF_RECORDED_NOT_VERIFIED';
};
export type MeasurementDetail = MeasurementSummary & {
  carrier: string | null; weighingReference: string; carrierCostReference: string | null;
  carrierCostRecordedAt: string | null; packagingCostReference: string | null;
  packagingCostRecordedAt: string | null; reason: string; actorId: string;
};
type List = { items: MeasurementSummary[]; nextBeforeRevision: number | null };
const path = (id: string) => `/orders/admin/${encodeURIComponent(id)}/shipping-measurements`;

export const shippingMeasurementsApi = {
  async list(id: string, before: number | null, signal?: AbortSignal): Promise<List> {
    return (await apiFetch<List>(path(id) + (before === null ? '' : `?beforeRevision=${before}`), {
      token: getAccessToken(), signal,
    })).data;
  },
  async detail(id: string, revision: number, signal?: AbortSignal): Promise<MeasurementDetail> {
    return (await apiFetch<{ measurement: MeasurementDetail }>(`${path(id)}/${revision}`, {
      token: getAccessToken(), signal,
    })).data.measurement;
  },
  async record(id: string, input: MeasurementInput, key: string): Promise<MeasurementSummary> {
    return (await apiFetch<{ measurement: MeasurementSummary }>(path(id), {
      token: getAccessToken(), method: 'POST', body: input, headers: { 'Idempotency-Key': key },
    })).data.measurement;
  },
};
