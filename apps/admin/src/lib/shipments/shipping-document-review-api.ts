import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export const SHIPPING_COSTS_ATTEST = 'shipping.costs.attest';
export type DocumentReviewDecision = 'STAFF_DOCUMENTS_ATTESTED' | 'REJECTED';
type ReviewFlags = { documentsInspected: boolean; nonOverlappingCostsConfirmed: boolean; documentedZeroConfirmed: boolean };
export type DocumentReviewInput = ReviewFlags & {
  expectedReviewRevision: number | null; decision: DocumentReviewDecision; carrierReceiptIdentifier: string | null;
  reviewReference: string | null; reason: string;
};
type NonFinancial = { providerVerified: false; financialAdjustmentAuthorized: false };
export type DocumentReviewSummary = ReviewFlags & NonFinancial & {
  id: string; orderId: string; evidenceRevisionId: string; revision: number; status: DocumentReviewDecision; createdAt: string;
};
type PrivateReview = DocumentReviewSummary & {
  reviewReference: string | null; carrierReceiptIdentifier: string | null; recordedReason: string; reviewerId: string;
};
export type DocumentReviewEvidence = {
  id: string; orderId: string; fulfillmentId: string; shipmentId: string | null; revision: number; isCurrent: boolean;
  goodsWeightGrams: number; packagingWeightGrams: number; grossWeightGrams: number; outerLengthMm: number; outerWidthMm: number; outerHeightMm: number;
  measuredAt: string; weighingReference: string; carrier: string | null;
  carrierCostRial: string | null; carrierCostReference: string | null; carrierCostRecordedAt: string | null;
  packagingCostRial: string | null; packagingCostReference: string | null; packagingCostRecordedAt: string | null;
  measurementActorId: string; completeCostsRecorded: boolean;
};
export type DocumentReviewDetail = NonFinancial & { evidence: DocumentReviewEvidence; review: PrivateReview | null };
const path = (orderId: string, revision: number | 'current') => `/orders/admin/${encodeURIComponent(orderId)}/shipping-measurements/${revision}/document-review`;
export const shippingDocumentReviewApi = {
  async current(orderId: string, signal?: AbortSignal): Promise<DocumentReviewDetail> {
    return (await apiFetch<DocumentReviewDetail>(path(orderId, 'current'), { token: getAccessToken(), signal })).data;
  },
  async record(orderId: string, revision: number, input: DocumentReviewInput, key: string, signal?: AbortSignal): Promise<DocumentReviewSummary> {
    return (await apiFetch<{ review: DocumentReviewSummary }>(path(orderId, revision), {
      token: getAccessToken(), method: 'POST', body: input, headers: { 'Idempotency-Key': key }, signal,
    })).data.review;
  },
};
