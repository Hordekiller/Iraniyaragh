import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { applySeoBulk, getSeoAudit, listSeoPages, previewSeoBulk, updateSeoPage } from './seo-api';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: vi.fn(() => 'staff-token') }));
vi.mock('@/lib/catalog/catalog-api', () => ({ createIdempotencyKey: () => 'seo-bulk-test-key' }));

describe('SEO API contract', () => {
  beforeEach(() => vi.mocked(apiFetch).mockResolvedValue({ data: { items: [] } } as never));

  it('uses the existing staff token for page reads and encodes a page key on update', async () => {
    await listSeoPages();
    expect(apiFetch).toHaveBeenCalledWith('/catalog/admin/seo/pages', expect.objectContaining({ token: 'staff-token' }));
    vi.mocked(apiFetch).mockResolvedValueOnce({ data: { page: { key: 'contact' } } } as never);
    await updateSeoPage('contact/unsafe', { expectedVersion: 2, seoTitle: 'تماس', seoImageAssetId: null });
    expect(apiFetch).toHaveBeenLastCalledWith('/catalog/admin/seo/pages/contact%2Funsafe', expect.objectContaining({ method: 'PUT', token: 'staff-token', body: { expectedVersion: 2, seoTitle: 'تماس', seoImageAssetId: null } }));
    expect(getAccessToken).toHaveBeenCalled();
  });

  it('bounds the audit request and sends a stable retry key only for approved writes', async () => {
    await getSeoAudit({ kind: 'products', issue: 'missing_content', page: 2, search: ' لولا ' });
    expect(apiFetch).toHaveBeenCalledWith('/catalog/admin/seo/audit?kind=products&issue=missing_content&page=2&perPage=25&search=%D9%84%D9%88%D9%84%D8%A7', expect.objectContaining({ token: 'staff-token' }));
    const input = { kind: 'products' as const, mode: 'generate' as const, ids: ['p1'], fields: ['seoTitle' as const] };
    await previewSeoBulk(input);
    expect(apiFetch).toHaveBeenLastCalledWith('/catalog/admin/seo/bulk/preview', expect.objectContaining({ method: 'POST', body: input }));
    await applySeoBulk({ ...input, previewDigest: 'digest' }, 'same-retry-key');
    expect(apiFetch).toHaveBeenLastCalledWith('/catalog/admin/seo/bulk/apply', expect.objectContaining({ method: 'POST', body: { ...input, previewDigest: 'digest' }, headers: { 'Idempotency-Key': 'same-retry-key' } }));
  });
});
