'use client';

import { useState } from 'react';
import {
  Alert, Button, Card, CardContent, Dialog, DialogActions, DialogContent,
  DialogContentText, DialogTitle, Stack, TextField, Typography,
} from '@mui/material';
import type { ProductDetail, ProductSlugUpdateRequest } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { createIdempotencyKey, getProduct, updateProductSlug } from '@/lib/catalog/catalog-api';

const PRODUCT_SLUG_MAX_LENGTH = 250;
const PRODUCT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

type Command = { input: ProductSlugUpdateRequest; key: string };

function productPath(slug: string) {
  return `/products/${encodeURIComponent(slug)}`;
}

export function ProductSlugCard({ product, canWrite, onServerProduct }: {
  product: ProductDetail;
  canWrite: boolean;
  onServerProduct: (product: ProductDetail) => void;
}) {
  const [editedSlug, setEditedSlug] = useState<string>();
  const [confirmation, setConfirmation] = useState<Command | null>(null);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Command | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState('');
  const slug = editedSlug ?? product.slug;
  const valid = slug.length <= PRODUCT_SLUG_MAX_LENGTH && PRODUCT_SLUG_PATTERN.test(slug);

  async function refresh() {
    setNeedsRefresh(true);
    try {
      const { product: current } = await getProduct(product.id);
      onServerProduct(current);
      setEditedSlug(undefined);
      setError('');
      setNeedsRefresh(false);
    } catch {
      setError('خواندن وضعیت فعلی کالا ممکن نشد. دوباره تلاش کنید.');
    }
  }

  async function save(command: Command) {
    setConfirmation(null);
    setPending(command);
    setSaving(true);
    setError('');
    try {
      await updateProductSlug(product.id, command.input, command.key);
      setPending(null);
      await refresh();
    } catch (reason) {
      if (reason instanceof ApiClientError && reason.statusCode < 500 && reason.code !== 'CONFLICT' && reason.statusCode !== 429) {
        setPending(null);
        if (reason.code === 'DUPLICATE_SLUG') setError('این آدرس قبلاً برای کالایی رزرو شده است.');
        else if (reason.code === 'STALE_VERSION') {
          setNeedsRefresh(true);
          setError('اطلاعات کالا تغییر کرده است. نسخهٔ جدید را دریافت کنید.');
        } else if (reason.statusCode === 401 || reason.statusCode === 403) setError('مجوز یا نشست معتبر برای تغییر آدرس در دسترس نیست.');
        else setError('درخواست تغییر آدرس پذیرفته نشد.');
      } else {
        setError('نتیجهٔ درخواست مشخص نیست. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setSaving(false);
    }
  }

  return <Card variant="outlined"><CardContent><Stack spacing={2}>
    <Typography component="h2" variant="subtitle1" fontWeight={800}>ویرایش آدرس محصول</Typography>
    <Typography variant="body2">آدرس فعلی <bdi dir="ltr" style={{ overflowWrap: 'anywhere' }}>{productPath(product.slug)}</bdi></Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {canWrite && <>
      <TextField
        label="شناسهٔ آدرس جدید"
        value={slug}
        onChange={event => { setEditedSlug(event.target.value); setError(''); }}
        disabled={saving || !!pending || needsRefresh}
        error={!!editedSlug && !valid}
        helperText="حروف کوچک انگلیسی، عدد و خط تیره بین بخش‌ها"
        slotProps={{ htmlInput: { dir: 'ltr', maxLength: PRODUCT_SLUG_MAX_LENGTH } }}
      />
      {valid && slug !== product.slug && <Typography variant="body2">آدرس جدید <bdi dir="ltr" style={{ overflowWrap: 'anywhere' }}>{productPath(slug)}</bdi></Typography>}
      {needsRefresh ? (
        <Button disabled={saving} onClick={async () => {
          setSaving(true);
          try { await refresh(); } finally { setSaving(false); }
        }}>دریافت وضعیت فعلی کالا</Button>
      ) : pending ? (
        <Button disabled={saving} onClick={() => void save(pending)}>ارسال دوبارهٔ همان درخواست</Button>
      ) : (
        <Button variant="outlined" disabled={saving || !valid || slug === product.slug || product.version === undefined} onClick={() => {
          if (product.version !== undefined) setConfirmation({
            input: { slug, expectedVersion: product.version },
            key: createIdempotencyKey('product-slug'),
          });
        }}>بررسی تغییر آدرس</Button>
      )}
    </>}
  </Stack></CardContent>
  <Dialog open={!!confirmation} onClose={() => setConfirmation(null)} aria-labelledby="product-url-confirmation-title" aria-describedby="product-url-confirmation-description">
    <DialogTitle id="product-url-confirmation-title">تأیید تغییر آدرس محصول</DialogTitle>
    <DialogContent>
      <DialogContentText id="product-url-confirmation-description">
        پس از ذخیره، آدرس قبلی با ریدایرکت دائمی به آدرس جدید منتقل می‌شود. این ریدایرکت برای کالای قابل نمایش عمومی فعال است.
      </DialogContentText>
      <Typography dir="ltr" sx={{ overflowWrap: 'anywhere', mt: 2 }}>{confirmation && productPath(confirmation.input.slug)}</Typography>
    </DialogContent>
    <DialogActions>
      <Button autoFocus onClick={() => setConfirmation(null)}>انصراف</Button>
      <Button variant="contained" onClick={() => { if (confirmation && canWrite) void save(confirmation); }}>تأیید و ذخیره</Button>
    </DialogActions>
  </Dialog>
  </Card>;
}
