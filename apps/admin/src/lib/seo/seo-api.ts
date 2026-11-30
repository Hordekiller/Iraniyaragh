import type { SeoAuditKind, SeoAuditIssue, SeoAuditResponse, SeoBulkApplyResponse, SeoBulkInput, SeoBulkPreviewResponse, SeoMetadataFields, SeoPageListResponse, SeoPageResponse } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { createIdempotencyKey } from '@/lib/catalog/catalog-api';

export async function listSeoPages(signal?: AbortSignal): Promise<SeoPageListResponse['data']['items']> {
  const response = await apiFetch<SeoPageListResponse['data']>('/catalog/admin/seo/pages', { token: getAccessToken(), signal });
  return response.data.items;
}

export async function updateSeoPage(key: string, input: SeoMetadataFields & { expectedVersion: number; seoImageAssetId: string | null }): Promise<SeoPageResponse['data']['page']> {
  const response = await apiFetch<SeoPageResponse['data']>(`/catalog/admin/seo/pages/${encodeURIComponent(key)}`, { method: 'PUT', token: getAccessToken(), body: input });
  return response.data.page;
}

export async function getSeoAudit(query: { kind: SeoAuditKind; issue: SeoAuditIssue; page: number; search?: string }, signal?: AbortSignal): Promise<SeoAuditResponse['data']> {
  const params = new URLSearchParams({ kind: query.kind, issue: query.issue, page: String(query.page), perPage: '25' });
  if (query.search?.trim()) params.set('search', query.search.trim());
  const response = await apiFetch<SeoAuditResponse['data']>(`/catalog/admin/seo/audit?${params}`, { token: getAccessToken(), signal });
  return response.data;
}

export async function previewSeoBulk(input: SeoBulkInput): Promise<SeoBulkPreviewResponse['data']> {
  const response = await apiFetch<SeoBulkPreviewResponse['data']>('/catalog/admin/seo/bulk/preview', { method: 'POST', token: getAccessToken(), body: input });
  return response.data;
}

export async function applySeoBulk(input: SeoBulkInput & { previewDigest: string }, idempotencyKey: string = createIdempotencyKey('seo-bulk')): Promise<SeoBulkApplyResponse['data']> {
  const response = await apiFetch<SeoBulkApplyResponse['data']>('/catalog/admin/seo/bulk/apply', { method: 'POST', token: getAccessToken(), body: input, headers: { 'Idempotency-Key': idempotencyKey } });
  return response.data;
}
