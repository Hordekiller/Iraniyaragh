import type { BlogMediaOption, BlogMediaUploadRequest } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { uploadMediaObject } from '@/lib/catalog/media-api';
import { confirmBlogImageUpload, readBlogImageStatus, startBlogImageUpload } from './blog-api';

export const BLOG_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const BLOG_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const hasPersianAlt = (alt: string) => /(?=\p{Script=Arabic})\p{Letter}/u.test(alt);

export function blogImageMime(type: string): type is BlogMediaUploadRequest['declaredMime'] {
  return BLOG_IMAGE_TYPES.some(mime => mime === type);
}

export type BlogImageAttempt = {
  key: string;
  id?: string;
  uploaded?: boolean;
  confirmed?: boolean;
};

export type BlogImageProgress = { stage: 'uploading'; percent: number } | { stage: 'processing' };

class ImageProcessingError extends Error {}

function uploadErrorMessage(error: unknown): string {
  if (error instanceof ImageProcessingError) return error.message;
  if (error instanceof ApiClientError) {
    if (error.code === 'MEDIA_UPLOAD_EXPIRED') return 'مهلت بارگذاری تمام شده است. دوباره تلاش کنید.';
    if (error.code === 'AUTH_REAUTHENTICATION_REQUIRED' || error.code === 'AUTH_SESSION_INVALID') return error.message;
    if (error.code === 'MEDIA_TOO_LARGE' || error.code === 'VALIDATION_ERROR') return 'اندازه، نوع فایل یا متن جایگزین را بررسی کنید.';
    if (error.code === 'MEDIA_TYPE_UNSUPPORTED' || error.code === 'MEDIA_CHECKSUM_MISMATCH') return 'محتوای فایل با نوع یا اندازهٔ اعلام‌شده مطابقت ندارد.';
  }
  return 'بارگذاری یا پردازش تصویر تأیید نشد. دوباره تلاش کنید.';
}

export { uploadErrorMessage };

export function restartBlogImageUpload(error: unknown): boolean {
  return error instanceof ImageProcessingError || (error instanceof ApiClientError && error.code === 'MEDIA_UPLOAD_EXPIRED');
}

function waitForProcessing(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, 1_500);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

export async function uploadBlogImage(
  file: File,
  input: BlogMediaUploadRequest,
  attempt: BlogImageAttempt,
  progress: (progress: BlogImageProgress) => void,
  signal: AbortSignal,
): Promise<BlogMediaOption> {
  let id = attempt.id;
  if (!id || !attempt.uploaded) {
    progress({ stage: 'uploading', percent: 0 });
    const upload = await startBlogImageUpload(input, attempt.key, signal);
    id = upload.mediaId;
    attempt.id = id;
    await uploadMediaObject(upload, file, percent => progress({ stage: 'uploading', percent }), signal);
    attempt.uploaded = true;
  }
  progress({ stage: 'processing' });
  if (!attempt.confirmed) {
    try {
      await confirmBlogImageUpload(id, attempt.key, signal);
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.code !== 'MEDIA_NOT_READY') throw error;
      const status = await readBlogImageStatus(id, signal);
      if (status.state === 'FAILED' || status.state === 'ARCHIVED') {
        throw new ImageProcessingError('تصویر آماده نشد. دوباره تلاش کنید یا فایل دیگری انتخاب کنید.');
      }
      throw error;
    }
    attempt.confirmed = true;
  }
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const status = await readBlogImageStatus(id, signal);
    if (status.state === 'READY' && status.image) return status.image;
    if (status.state === 'FAILED' || status.state === 'ARCHIVED' || status.state === 'READY') {
      throw new ImageProcessingError('تصویر آماده نشد. دوباره تلاش کنید یا فایل دیگری انتخاب کنید.');
    }
    await waitForProcessing(signal);
  }
  throw new Error('Image processing is still pending.');
}
