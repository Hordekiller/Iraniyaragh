'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
} from '@mui/material';
import { CatalogImageFields, emptyImage, type ImageFields } from './CatalogImageFields';
import { ApiClientError } from '@/lib/api/client';
import { createBrand, createIdempotencyKey, updateBrand } from '@/lib/catalog/catalog-api';
import { SLUG_PATTERN } from '@/lib/catalog/catalog-labels';
import { FormField } from '@/components/ui/FormField';
import { useFeedback } from '@/components/ui/FeedbackProvider';
import type { BrandSummary } from '@iranyaragh/contracts';
import { SeoMetadataEditor, emptySeoDraft, seoDraft } from '@/components/seo/SeoMetadataEditor';

type BrandDialogProps = {
  open: boolean;
  onClose: () => void;
  /** When present the dialog edits this brand instead of creating a new one. */
  brand?: BrandSummary | null;
  onSaved: (entity?: { id: string; name: string; slug: string } | null) => void;
};

export function BrandDialog({ open, onClose, brand, onSaved }: BrandDialogProps) {
  const feedback = useFeedback();
  const [image, setImage] = useState<ImageFields>(emptyImage);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [seo, setSeo] = useState(emptySeoDraft);
  const [seoIntro, setSeoIntro] = useState('');
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setImage({ imageAssetId: brand?.imageAssetId ?? null, imageAlt: brand?.imageAlt ?? '', shopOrder: brand?.shopOrder ?? 0, shopFeatured: brand?.shopFeatured ?? false });
      setName(brand?.name ?? '');
      setSlug(brand?.slug ?? '');
      setSeo(seoDraft(brand));
      setSeoIntro(brand?.seoIntro ?? '');
      setErrors({});
      setSubmitError(null);
      idempotencyKey.current = null;
    }
  }, [open, brand]);

  function validate(): boolean {
    const next: { name?: string; slug?: string } = {};
    if (!name.trim()) next.name = 'نام برند الزامی است.';
    else if (name.trim().length > 150) next.name = 'حداکثر ۱۵۰ کاراکتر.';
    if (brand) {
      if (slug !== brand.slug) next.slug = 'نشانی عمومی برند قابل تغییر نیست.';
    } else if (!slug.trim()) next.slug = 'شناسه (Slug) الزامی است.';
    else if (!SLUG_PATTERN.test(slug)) next.slug = 'شناسه فقط شامل a-z، عدد و خط تیره (-) باشد.';
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      let saved: { id: string; name: string; slug: string };
      if (brand) {
        // The read-only persisted slug is not an update field. Legacy Unicode URLs
        // can keep their exact identity without passing the stricter creation validator.
        saved = (await updateBrand(brand.id, { ...image, ...seo, seoIntro, name: name.trim() })).brand;
        feedback.success(`برند «${name.trim()}» به‌روزرسانی شد.`);
      } else {
        idempotencyKey.current ??= createIdempotencyKey('catalog-brand');
        saved = (await createBrand({ ...image, ...seo, seoIntro, name: name.trim(), slug: slug.trim() }, idempotencyKey.current)).brand;
        feedback.success(`برند «${name.trim()}» ساخته شد.`);
      }
      idempotencyKey.current = null;
      onSaved(saved);
      onClose();
    } catch (error) {
      setSubmitError(
        error instanceof ApiClientError ? error.message : 'ذخیرهٔ برند ناموفق بود؛ دوباره تلاش کنید.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onClose={() => { idempotencyKey.current = null; onClose(); }} fullWidth maxWidth="sm" aria-labelledby="brand-dialog-title">
      <DialogTitle id="brand-dialog-title">{brand ? 'ویرایش برند' : 'برند جدید'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          {submitError ? <Alert severity="error">{submitError}</Alert> : null}
          <FormField
            label="نام برند"
            required
            htmlFor="brand-name"
            error={Boolean(errors.name)}
            errorText={errors.name}
          >
            <TextField
              id="brand-name"
              size="small"
              autoFocus
              value={name}
               onChange={(event) => { idempotencyKey.current = null; setName(event.target.value); }}
            />
          </FormField>
          <FormField
            label="شناسهٔ یکتا (Slug)"
            required
            htmlFor="brand-slug"
            helperText={brand ? 'نشانی عمومی برند پس از ایجاد ثابت می‌ماند.' : 'نمونه: abanlock'}
            error={Boolean(errors.slug)}
            errorText={errors.slug}
          >
            <TextField
              id="brand-slug"
              size="small"
              dir="ltr"
              value={slug}
              slotProps={{ htmlInput: { readOnly: Boolean(brand) } }}
              disabled={submitting}
               onChange={(event) => { idempotencyKey.current = null; setSlug(event.target.value.toLocaleLowerCase('en-US').replace(/\s+/g, '-')); }}
            />
          </FormField>
          <CatalogImageFields value={image} disabled={submitting} onChange={value => { idempotencyKey.current = null; setImage(value); }} />
          <TextField label="معرفی کوتاه برند" value={seoIntro} disabled={submitting} multiline minRows={2} onChange={event => { idempotencyKey.current = null; setSeoIntro(event.target.value); }} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <SeoMetadataEditor value={seo} onChange={value => { idempotencyKey.current = null; setSeo(value); }} automaticTitle={name || 'نام برند'} automaticDescription={`کالاهای برند ${name || 'برند'} در ایرانی یراق؛ مشاهدهٔ مشخصات و قیمت محصولات منتشرشده.`} path={`/brands/${slug || 'brand'}`} disabled={submitting} />
        </Stack>
      </DialogContent>
      <DialogActions>
          <Button type="button" onClick={() => { idempotencyKey.current = null; onClose(); }} color="inherit">
          انصراف
        </Button>
        <Button type="submit" variant="contained" disabled={submitting} onClick={(e) => void submit(e)}>
          {submitting ? 'در حال ذخیره…' : brand ? 'ذخیرهٔ تغییرات' : 'ساخت برند'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
