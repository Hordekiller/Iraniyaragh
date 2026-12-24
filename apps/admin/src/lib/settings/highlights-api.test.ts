import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listHighlightVideos, startHighlightVideo, confirmHighlightVideo, archiveHighlightVideo } from './highlight-video-api';
import { readHomepageHighlights, saveHomepageHighlights } from './homepage-highlights-api';
import { apiFetch } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/auth/token-store', () => ({ getAccessToken: () => 'fixture-token' }));
vi.mock('@/lib/catalog/catalog-api', () => ({
  createIdempotencyKey: (scope: string) => scope + '-fixture',
}));
const request = vi.mocked(apiFetch);

describe('highlight transport contracts', () => {
  beforeEach(() => { request.mockReset(); });

  it('reads without a selected ID and encodes a selected ID', async () => {
    const data = { enabled: true, items: [] };
    const signal = new AbortController().signal;
    request.mockResolvedValue({ data } as never);
    expect(await listHighlightVideos(signal)).toEqual(data);
    expect(request).toHaveBeenLastCalledWith('/catalog/admin/highlight-videos', { token: 'fixture-token', signal });
    expect(await listHighlightVideos(signal, 'a/b?')).toEqual(data);
    expect(request).toHaveBeenLastCalledWith('/catalog/admin/highlight-videos?selectedId=a%2Fb%3F', { token: 'fixture-token', signal });
  });

  it('preserves media metadata, revision and mutation idempotency keys', async () => {
    const upload = { mediaId: 'a/b' };
    request.mockResolvedValueOnce({ data: { upload } } as never);
    expect(await startHighlightVideo(new File(['video'], 'clip.mp4', { type: 'video/mp4' }), 'نصب')).toEqual(upload);
    expect(request).toHaveBeenLastCalledWith('/catalog/admin/highlight-videos/uploads', {
      token: 'fixture-token', method: 'POST',
      body: { originalFilename: 'clip.mp4', declaredMime: 'video/mp4', bytes: 5, altText: 'نصب' },
      headers: { 'Idempotency-Key': 'highlight-video-upload-fixture' },
    });
    const media = { id: 'a/b' };
    request.mockResolvedValueOnce({ data: { media } } as never);
    expect(await confirmHighlightVideo('a/b')).toEqual(media);
    expect(request).toHaveBeenLastCalledWith('/catalog/admin/highlight-videos/a%2Fb/confirm', {
      token: 'fixture-token', method: 'POST', body: {}, headers: { 'Idempotency-Key': 'highlight-video-confirm-fixture' },
    });
    request.mockResolvedValueOnce({ data: {} } as never);
    await archiveHighlightVideo('a/b', 7);
    expect(request).toHaveBeenLastCalledWith('/catalog/admin/highlight-videos/a%2Fb/archive', {
      token: 'fixture-token', method: 'POST', body: { expectedVersion: 7 },
      headers: { 'Idempotency-Key': 'highlight-video-archive-fixture' },
    });
  });

  it('preserves optimistic concurrency, cancellation and caller idempotency', async () => {
    const config = { version: 5, groups: [] };
    const signal = new AbortController().signal;
    request.mockResolvedValue({ data: { config } } as never);
    expect(await readHomepageHighlights(signal)).toEqual(config);
    expect(request).toHaveBeenLastCalledWith('/catalog/homepage-highlights/admin', { token: 'fixture-token', signal });
    const body = { expectedVersion: 4, groups: [] };
    expect(await saveHomepageHighlights(body, 'stable-fixture-key', signal)).toEqual(config);
    expect(request).toHaveBeenLastCalledWith('/catalog/homepage-highlights/admin', {
      token: 'fixture-token', signal, method: 'PUT', body, headers: { 'Idempotency-Key': 'stable-fixture-key' },
    });
  });
});
