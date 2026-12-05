'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, LinearProgress, Stack, TextField, Typography } from '@mui/material';
import type { BlogMediaOption } from '@iranyaragh/contracts';
import {
  BLOG_IMAGE_MAX_BYTES, BLOG_IMAGE_TYPES, blogImageMime, hasPersianAlt, restartBlogImageUpload,
  uploadBlogImage, uploadErrorMessage, type BlogImageAttempt, type BlogImageProgress,
} from '@/lib/blog/blog-image-upload';

export function BlogImageUpload({ onReady }: { onReady: (image: BlogMediaOption) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<BlogImageProgress | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const attempt = useRef<BlogImageAttempt | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const upload = async () => {
    const declaredMime = file?.type;
    if (!file || !declaredMime || !blogImageMime(declaredMime) || !hasPersianAlt(alt) || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const current = attempt.current ?? { key: `blog-image-${globalThis.crypto.randomUUID()}` };
    attempt.current = current;
    setError(null);
    try {
      const image = await uploadBlogImage(file, { originalFilename: file.name, declaredMime, bytes: file.size, altText: alt.trim() }, current, setProgress, controller.signal);
      if (!controller.signal.aborted) onReady(image);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (restartBlogImageUpload(cause)) attempt.current = null;
        setError(uploadErrorMessage(cause));
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setProgress(null);
    }
  };

  return <Stack gap={1.5} sx={{ mb: 3 }}>
    <Button variant="outlined" disabled={progress !== null} onClick={() => inputRef.current?.click()} sx={{ alignSelf: 'flex-start' }}>
      انتخاب فایل تصویر
    </Button>
    <input ref={inputRef} aria-label="فایل تصویر وبلاگ" type="file" hidden accept={BLOG_IMAGE_TYPES.join(',')} onChange={event => {
        const selected = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!selected) return;
        attempt.current = null;
        const valid = blogImageMime(selected.type) && selected.size > 0 && selected.size <= BLOG_IMAGE_MAX_BYTES && selected.name.length <= 255;
        setFile(valid ? selected : null);
        setError(valid ? null : 'یک تصویر JPEG، PNG یا WebP با حجم حداکثر ۲۰ مگابایت و نام معتبر انتخاب کنید.');
      }} />
    {file && <>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{file.name}</Typography>
      <TextField label="متن جایگزین فارسی برای فایل" value={alt} required disabled={progress !== null}
        inputProps={{ maxLength: 200 }} onChange={event => { setAlt(event.target.value); attempt.current = null; setError(null); }} />
      <Button variant="contained" disabled={!hasPersianAlt(alt) || progress !== null} onClick={() => void upload()} sx={{ alignSelf: 'flex-start' }}>
        {error ? 'تلاش دوباره' : 'بارگذاری تصویر'}
      </Button>
    </>}
    {progress && <>
      <Typography role="status" variant="body2">{progress.stage === 'uploading' ? 'در حال ارسال تصویر…' : 'در حال بررسی و پردازش تصویر…'}</Typography>
      <LinearProgress aria-label="پیشرفت بارگذاری تصویر" variant={progress.stage === 'uploading' ? 'determinate' : 'indeterminate'}
        value={progress.stage === 'uploading' ? progress.percent : undefined} />
    </>}
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>;
}
