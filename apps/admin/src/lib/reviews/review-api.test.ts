import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api/client';
import { createReview, editReview, listReviews, moderateReview, replyToReview, reviewHistory, reviewProducts, verifyReview } from './review-api';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'test-staff-session' }));

describe('review management API client', () => {
  beforeEach(() => { vi.mocked(apiFetch).mockReset(); });

  it('serializes decimal ratings, scope filters and the date window, and omits empty filters', async () => {
    const data = { items: [], meta: { page: 2, pages: 2, total: 10, perPage: 10 }, pending: 0 };
    const signal = new AbortController().signal;
    vi.mocked(apiFetch).mockResolvedValue({ data });
    expect(await listReviews({
      page: 2, status: 'DRAFT', q: '', rating: 4.8, productId: 'p1', customerId: undefined,
      source: 'ADMIN_ENTERED_OFFLINE', verified: 'false', from: '2026-12-01T00:00:00Z',
    }, signal)).toEqual(data);
    const [path, options] = vi.mocked(apiFetch).mock.calls[0]!;
    const url = new URL(path, 'https://admin.example');
    expect(url.pathname).toBe('/reviews/admin');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2', status: 'DRAFT', rating: '4.8', productId: 'p1', source: 'ADMIN_ENTERED_OFFLINE',
      verified: 'false', from: '2026-12-01T00:00:00Z',
    });
    expect(options).toEqual({ token: 'test-staff-session', signal });
  });

  it('encodes product and history lookups and forwards the cancellation signal', async () => {
    const signal = new AbortController().signal;
    const choice = { id: 'p1', name: 'لولا', sku: 'HINGE & LOCK' };
    const history = { items: [], hasMore: true };
    vi.mocked(apiFetch).mockResolvedValueOnce({ data: { items: [choice] } }).mockResolvedValueOnce({ data: history });
    expect(await reviewProducts(choice.sku, signal)).toEqual([choice]);
    expect(await reviewHistory('r/1', 3, signal)).toEqual(history);
    const options = { token: 'test-staff-session', signal };
    expect(apiFetch).toHaveBeenNthCalledWith(1, '/reviews/admin/products?q=HINGE+%26+LOCK', options);
    expect(apiFetch).toHaveBeenNthCalledWith(2, '/reviews/admin/r%2F1/history?page=3', options);
  });

  it('keeps each write on its authorized endpoint with its original retry key and version', async () => {
    const input = { displayName: 'مشتری آزمون', rating: 4.5, title: null, body: 'متن آزمایشی نظر مشتری' };
    const create = { ...input, productId: 'p1', draft: true };
    const edit = { ...input, expectedVersion: 2 };
    const verification = { expectedVersion: 3, offlineReference: 'TEST-REF', verified: true };
    const moderation = { expectedVersion: 4, action: 'approve' as const, note: null };
    const reply = { expectedVersion: 5, reply: 'متشکریم' };
    const result = { data: { review: { id: 'r1' } } };
    vi.mocked(apiFetch).mockResolvedValue(result);
    expect(await createReview(create, 'create-key')).toEqual(result);
    expect(await editReview('r1', edit, 'edit-key')).toEqual(result);
    expect(await verifyReview('r1', verification, 'verify-key')).toEqual(result);
    expect(await moderateReview('r1', moderation, 'moderate-key')).toEqual(result.data.review);
    expect(await replyToReview('r1', reply, 'reply-key')).toEqual(result.data.review);
    const command = (method: string, body: unknown, key: string) => expect.objectContaining({
      method, body, token: 'test-staff-session', headers: { 'Idempotency-Key': key },
    });
    expect(apiFetch).toHaveBeenNthCalledWith(1, '/reviews/admin', command('POST', create, 'create-key'));
    expect(apiFetch).toHaveBeenNthCalledWith(2, '/reviews/admin/r1', command('PUT', edit, 'edit-key'));
    expect(apiFetch).toHaveBeenNthCalledWith(3, '/reviews/admin/r1/purchase-verification', command('PUT', verification, 'verify-key'));
    expect(apiFetch).toHaveBeenNthCalledWith(4, '/reviews/admin/r1/moderate', command('POST', moderation, 'moderate-key'));
    expect(apiFetch).toHaveBeenNthCalledWith(5, '/reviews/admin/r1/reply', command('POST', reply, 'reply-key'));
  });
});
