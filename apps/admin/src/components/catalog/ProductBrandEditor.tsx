'use client';

import { useEffect, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TextField,
} from '@mui/material';
import type { BrandSummary, ProductBrandUpdateRequest, ProductDetail } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { createIdempotencyKey, getProduct, listBrands, updateProductBrand } from '@/lib/catalog/catalog-api';
import { FormField } from '@/components/ui/FormField';

type Command = { input: ProductBrandUpdateRequest; key: string };

export function ProductBrandEditor({ product, canWrite, onServerProduct }: {
  product: ProductDetail;
  canWrite: boolean;
  onServerProduct: (product: ProductDetail) => void;
}) {
  const [draft, setDraft] = useState<{ brandId: string | null; version: number } | null>(null);
  const [selected, setSelected] = useState('');
  const [brands, setBrands] = useState<BrandSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Command | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!draft || !canWrite) return;
    const controller = new AbortController();
    listBrands(controller.signal).then(items => {
      if (!controller.signal.aborted) setBrands(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError('خواندن فهرست برندها ممکن نشد.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [draft, canWrite, loadKey]);

  function open() {
    if (!canWrite || product.version === undefined) return;
    setSelected(product.brandId ?? '');
    setBrands(null);
    setError('');
    setLoading(true);
    setNeedsRefresh(false);
    setPending(null);
    setDraft({ brandId: product.brandId, version: product.version });
  }

  async function refresh() {
    setNeedsRefresh(true);
    setError('');
    try {
      const { product: current } = await getProduct(product.id);
      onServerProduct(current);
      setDraft(null);
      setNeedsRefresh(false);
    } catch {
      setError('خواندن وضعیت فعلی کالا ممکن نشد. دوباره تلاش کنید.');
    }
  }

  async function save(command: Command) {
    if (!canWrite) return;
    setSaving(true);
    setPending(command);
    setError('');
    try {
      await updateProductBrand(product.id, command.input, command.key);
      // An idempotent replay can return an older representation. Read the
      // current server version before replacing other controls on this page.
      setPending(null);
      await refresh();
    } catch (reason) {
      if (reason instanceof ApiClientError && reason.statusCode < 500 && reason.statusCode !== 429 && reason.code !== 'CONFLICT') {
        setPending(null);
        if (reason.code === 'STALE_VERSION' || reason.code === 'IDEMPOTENCY_CONFLICT') {
          setNeedsRefresh(true);
          setError('اطلاعات کالا تغییر کرده است. نسخهٔ جدید را دریافت و سپس اصلاح برند را بررسی کنید.');
        } else if (reason.code === 'UNPROCESSABLE') {
          setError('اصلاح برند به‌دلیل وضعیت کالا یا کمپین تخفیف مرتبط ممکن نیست. ابتدا شرایط را بررسی کنید.');
        } else if (reason.code === 'INVALID_REFERENCE') {
          setError('برند انتخاب‌شده معتبر نیست. انصراف دهید و دوباره فهرست برندها را دریافت کنید.');
        } else {
          setError(reason.message);
        }
      } else {
        setError('نتیجهٔ درخواست مشخص نیست. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (!canWrite) return null;
  const changedVersion = draft !== null && draft.version !== product.version;
  const canSubmit = draft !== null && !changedVersion && brands !== null && !loading &&
    selected !== (draft.brandId ?? '') && (selected === '' || brands.some(brand => brand.id === selected));
  return <>
    <Button size="small" onClick={open} disabled={product.version === undefined}>اصلاح برند کالا</Button>
    <Dialog open={draft !== null} onClose={saving || pending || needsRefresh ? undefined : () => setDraft(null)} fullWidth maxWidth="sm"
      aria-labelledby="product-brand-title" aria-describedby="product-brand-description">
      <DialogTitle id="product-brand-title">اصلاح برند کالا</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText id="product-brand-description">
            فقط ارتباط این کالا با برند اصلاح می‌شود. آدرس، شناسه، تنوع‌ها، قیمت‌ها و موجودی تغییر نمی‌کنند. اگر برند واقعی مشخص نیست، گزینهٔ بدون برند را انتخاب کنید.
          </DialogContentText>
          {error && <Alert severity="error">{error}</Alert>}
          {changedVersion && !pending && !needsRefresh && <Alert severity="warning">نسخهٔ کالا تغییر کرده است؛ قبل از اصلاح، وضعیت فعلی را دریافت کنید.</Alert>}
          {brands === null && !loading && !needsRefresh && !pending && <Button onClick={() => { setLoading(true); setError(''); setLoadKey(value => value + 1); }}>بارگیری دوبارهٔ برندها</Button>}
          <FormField label="برند صحیح" htmlFor="product-brand-choice" disabled={loading || saving || !!pending || needsRefresh || changedVersion || brands === null}>
            <TextField id="product-brand-choice" size="small" select slotProps={{ select: { native: true } }} value={selected}
              onChange={event => { setSelected(event.target.value); setError(''); }}
              disabled={loading || saving || !!pending || needsRefresh || changedVersion || brands === null}>
              <option value="">بدون برند (نامشخص)</option>
              {brands?.map(brand => <option key={brand.id} value={brand.id}>{brand.name} ({brand.slug})</option>)}
            </TextField>
          </FormField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setDraft(null)} disabled={saving || !!pending || needsRefresh}>انصراف</Button>
        {needsRefresh || (changedVersion && !pending) ? <Button disabled={saving} onClick={async () => {
          setSaving(true);
          try { await refresh(); } finally { setSaving(false); }
        }}>دریافت وضعیت فعلی کالا</Button> : pending ?
          <Button disabled={saving} onClick={() => void save(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
          <Button variant="contained" disabled={saving || !canSubmit} onClick={() => {
            if (draft && canSubmit) void save({ input: { brandId: selected || null, expectedVersion: draft.version }, key: createIdempotencyKey('product-brand') });
          }}>تأیید و ذخیرهٔ برند</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
