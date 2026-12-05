import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlogMediaOption, BlogMediaUploadRequest, ProductMediaUploadResponse } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { uploadMediaObject } from '@/lib/catalog/media-api';
import { confirmBlogImageUpload, readBlogImageStatus, startBlogImageUpload } from './blog-api';
import { restartBlogImageUpload, uploadBlogImage, uploadErrorMessage, type BlogImageAttempt } from './blog-image-upload';

vi.mock('./blog-api', () => ({
  confirmBlogImageUpload: vi.fn(),
  readBlogImageStatus: vi.fn(),
  startBlogImageUpload: vi.fn(),
}));
vi.mock('@/lib/catalog/media-api', () => ({ uploadMediaObject: vi.fn() }));

const image: BlogMediaOption = { id: 'm1', url: '/card.webp', width: 480, height: 320, alt: 'تصویر آزمون', productName: '' };
const file = new File(['image'], 'test.webp', { type: 'image/webp' });
const input: BlogMediaUploadRequest = { originalFilename: file.name, declaredMime: 'image/webp', bytes: file.size, altText: image.alt };
const upload: ProductMediaUploadResponse['data']['upload'] = {
  mediaId: image.id, uploadUrl: 'https://storage.example.test/signed', method: 'PUT',
  requiredHeaders: {}, expiresAt: '2026-12-05T05:00:00Z', version: 1,
};
const apiError = (code: string) => new ApiClientError({ code, message: 'detail', requestId: '', statusCode: 409 });

afterEach(() => vi.useRealTimers());

describe('blog image upload attempts', () => {
  it('reports byte progress, waits through processing, and returns only a ready rendition', async () => {
    vi.useFakeTimers();
    vi.mocked(startBlogImageUpload).mockResolvedValue(upload);
    vi.mocked(uploadMediaObject).mockImplementation(async (_upload, _file, progress) => { progress(45); });
    vi.mocked(readBlogImageStatus)
      .mockResolvedValueOnce({ state: 'PROCESSING', version: 3, failureCode: null, image: null })
      .mockResolvedValueOnce({ state: 'READY', version: 4, failureCode: null, image });
    const attempt: BlogImageAttempt = { key: 'blog-image-test' };
    const progress = vi.fn();
    const signal = new AbortController().signal;
    const result = uploadBlogImage(file, input, attempt, progress, signal);

    await vi.advanceTimersByTimeAsync(1_500);
    await expect(result).resolves.toBe(image);
    expect(progress.mock.calls.flat()).toEqual([
      { stage: 'uploading', percent: 0 }, { stage: 'uploading', percent: 45 }, { stage: 'processing' },
    ]);
    expect(confirmBlogImageUpload).toHaveBeenCalledWith(image.id, attempt.key, signal);
    expect(attempt).toMatchObject({ id: image.id, uploaded: true, confirmed: true });
  });

  it('aborts pending polling and resumes the same confirmed upload without repeating PUT or confirm', async () => {
    vi.useFakeTimers();
    vi.mocked(readBlogImageStatus)
      .mockResolvedValueOnce({ state: 'PROCESSING', version: 3, failureCode: null, image: null })
      .mockResolvedValueOnce({ state: 'READY', version: 4, failureCode: null, image });
    const attempt = { key: 'blog-image-retry', id: image.id, uploaded: true, confirmed: true };
    const controller = new AbortController();
    const result = uploadBlogImage(file, input, attempt, vi.fn(), controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await expect(result).rejects.toBe(controller.signal.reason);

    await expect(uploadBlogImage(file, input, attempt, vi.fn(), new AbortController().signal)).resolves.toBe(image);
    expect(startBlogImageUpload).not.toHaveBeenCalled();
    expect(uploadMediaObject).not.toHaveBeenCalled();
    expect(confirmBlogImageUpload).not.toHaveBeenCalled();
  });

  it('requires a new attempt when an uncertain confirmation resolves to a terminal failure', async () => {
    vi.mocked(confirmBlogImageUpload).mockRejectedValueOnce(apiError('MEDIA_NOT_READY'));
    vi.mocked(readBlogImageStatus).mockResolvedValueOnce({ state: 'FAILED', version: 4, failureCode: 'MEDIA_TYPE_UNSUPPORTED', image: null });
    const attempt = { key: 'blog-image-failure', id: image.id, uploaded: true };
    const error = await uploadBlogImage(file, input, attempt, vi.fn(), new AbortController().signal)
      .then(() => { throw new Error('Expected the upload to fail'); }, cause => cause as unknown);
    expect(restartBlogImageUpload(error)).toBe(true);
    expect(uploadErrorMessage(error)).toContain('تصویر آماده نشد');
    expect(restartBlogImageUpload(apiError('MEDIA_UPLOAD_EXPIRED'))).toBe(true);
    expect(restartBlogImageUpload(apiError('AUTH_REAUTHENTICATION_REQUIRED'))).toBe(false);
  });
});
