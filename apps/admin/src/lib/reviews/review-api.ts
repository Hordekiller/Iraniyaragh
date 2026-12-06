import type {
  AdminReviewCreate, AdminReviewEdit, AdminReviewVerification, ProductReviewSource, ReviewHistoryResponse, ReviewProductOptionsResponse, AdminReviewListResponse, AdminReviewResponse, ProductReviewStatus, ReviewModerationRequest, ReviewReplyRequest,
} from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';

export const newReviewCommandKey = (command: string) => `review-${command}-${globalThis.crypto.randomUUID()}`;

export type ReviewFilters = {
  status?: ProductReviewStatus;
  q?: string;
  rating?: number;
  productId?: string;
  customerId?: string;
  source?: ProductReviewSource;
  verified?: 'true' | 'false';
  from?: string;
  to?: string;
};

export async function listReviews(query: ReviewFilters & { page: number }, signal?: AbortSignal) {
  const params = new URLSearchParams();
  for (const [field, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(field, String(value));
  }
  return (await apiFetch<AdminReviewListResponse['data']>(`/reviews/admin?${params}`, { token: getAccessToken(), signal })).data;
}

export async function reviewProducts(query: string, signal: AbortSignal) {
  const params = new URLSearchParams({ q: query });
  return (await apiFetch<ReviewProductOptionsResponse['data']>(`/reviews/admin/products?${params}`, { token: getAccessToken(), signal })).data.items;
}

export async function reviewHistory(id: string, page: number, signal: AbortSignal) {
  return (await apiFetch<ReviewHistoryResponse['data']>(`/reviews/admin/${encodeURIComponent(id)}/history?page=${page}`, { token: getAccessToken(), signal })).data;
}

function writeReview(path: string, method: 'POST' | 'PUT', body: AdminReviewCreate | AdminReviewEdit | AdminReviewVerification, key: string) {
  return apiFetch<AdminReviewResponse['data']>(path, { token: getAccessToken(), method, body, headers: { 'Idempotency-Key': key } });
}

export const createReview = (body: AdminReviewCreate, key: string) => writeReview('/reviews/admin', 'POST', body, key);
export const editReview = (id: string, body: AdminReviewEdit, key: string) => writeReview(`/reviews/admin/${encodeURIComponent(id)}`, 'PUT', body, key);
export const verifyReview = (id: string, body: AdminReviewVerification, key: string) => writeReview(`/reviews/admin/${encodeURIComponent(id)}/purchase-verification`, 'PUT', body, key);

export async function moderateReview(id: string, request: ReviewModerationRequest, key: string, signal?: AbortSignal) {
  return (await apiFetch<AdminReviewResponse['data']>(`/reviews/admin/${encodeURIComponent(id)}/moderate`, { token: getAccessToken(), signal, method: 'POST', body: request, headers: { 'Idempotency-Key': key } })).data.review;
}
export async function replyToReview(id: string, request: ReviewReplyRequest, key: string, signal?: AbortSignal) {
  return (await apiFetch<AdminReviewResponse['data']>(`/reviews/admin/${encodeURIComponent(id)}/reply`, { token: getAccessToken(), signal, method: 'POST', body: request, headers: { 'Idempotency-Key': key } })).data.review;
}
