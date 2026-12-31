'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Select,
  Stack,
  TextField,
} from '@mui/material';
import type { CategoryGuideSelection, CategorySummary } from '@iranyaragh/contracts';
import { CategoryGuidePicker, guideInputs } from './CategoryGuides';
import { CatalogImageFields, emptyImage, type ImageFields } from './CatalogImageFields';
import { ApiClientError } from '@/lib/api/client';
import { createCategory, createIdempotencyKey, getCategorySeo, updateCategory } from '@/lib/catalog/catalog-api';
import { categoryDescendants, categoryPaths } from '@/lib/catalog/category-hierarchy';
import { SLUG_PATTERN } from '@/lib/catalog/catalog-labels';
import { FormField } from '@/components/ui/FormField';
import { useFeedback } from '@/components/ui/FeedbackProvider';
import { SeoMetadataEditor, emptySeoDraft, seoDraft } from '@/components/seo/SeoMetadataEditor';
import { RichTextEditor } from '@/components/editor/RichTextEditor';
import type { RichTextEditorHandle } from '@/components/editor/RichTextEditor';

type CategoryDialogProps = {
  open: boolean;
  onClose: () => void;
  /** All categories (for the parent picker). */
  categories: CategorySummary[];
  /** When present the dialog edits this category instead of creating a new one. */
  category?: CategorySummary | null;
  initialParentId?: string;
  onSaved: (entity?: CategorySummary | null) => void;
};

export function CategoryDialog({ open, onClose, categories, category, initialParentId, onSaved }: CategoryDialogProps) {
  const feedback = useFeedback();
  const [image, setImage] = useState<ImageFields>(emptyImage);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [parentId, setParentId] = useState('');
  const [seo, setSeo] = useState(emptySeoDraft);
  const [seoIntro, setSeoIntro] = useState('');
  const [seoBodyHtml, setSeoBodyHtml] = useState('');
  const [guides, setGuides] = useState<CategoryGuideSelection[]>([]);
  const [seoFaq, setSeoFaq] = useState<Array<{ question: string; answer: string }>>([]);
  const [seoBodyLoading, setSeoBodyLoading] = useState(false);
  const editorRef = useRef<RichTextEditorHandle>(null);
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    if (open) {
      setImage({ imageAssetId: category?.imageAssetId ?? null, imageAlt: category?.imageAlt ?? '', shopOrder: category?.shopOrder ?? 0, shopFeatured: category?.shopFeatured ?? false });
      setName(category?.name ?? '');
      setSlug(category?.slug ?? '');
      setParentId(category?.parentId ?? initialParentId ?? '');
      setSeo(seoDraft(category));
      setSeoIntro(category?.seoIntro ?? '');
      setSeoBodyHtml('');
      setSeoFaq([]);
      setGuides([]);
      setSeoBodyLoading(Boolean(category));
      setErrors({});
      setSubmitError(null);
      idempotencyKey.current = null;
    }
  }, [open, category, initialParentId]);

  useEffect(() => {
    if (!open || !category) return;
    const controller = new AbortController();
    getCategorySeo(category.id, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setSeoBodyHtml(result.seoBodyHtml ?? ''); setSeoFaq(result.seoFaq ?? []); } })
      .catch(() => { if (!controller.signal.aborted) setSubmitError('بارگیری محتوای راهنمای دسته ناموفق بود. پنجره را دوباره باز کنید.'); })
      .finally(() => { if (!controller.signal.aborted) setSeoBodyLoading(false); });
    return () => controller.abort();
  }, [open, category]);

  const descendants = category ? categoryDescendants(categories, category.id) : new Set<string>();
  const paths = useMemo(() => categoryPaths(categories), [categories]);
  const parentOptions = categories.filter(item => !descendants.has(item.id));

  function validate(): boolean {
    const next: { name?: string; slug?: string } = {};
    if (!name.trim()) next.name = 'نام دسته‌بندی الزامی است.';
    else if (name.trim().length > 150) next.name = 'حداکثر ۱۵۰ کاراکتر.';
    if (!slug.trim()) next.slug = 'شناسه (Slug) الزامی است.';
    else if (!SLUG_PATTERN.test(slug)) next.slug = 'شناسه فقط شامل a-z، عدد و خط تیره (-) باشد.';
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!validate() || seoBodyLoading || submitError?.startsWith('بارگیری محتوای راهنمای دسته')) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      let saved: CategorySummary;
      if (category) {
        saved = { ...(await updateCategory(category.id, {
          ...image, ...seo, seoIntro, seoBodyHtml: editorRef.current?.getValue() ?? seoBodyHtml, seoFaq, name: name.trim(),
          slug: slug.trim(),
          parentId: parentId || null,
        })).category, productCount: category.productCount };
        feedback.success(`دسته‌بندی «${name.trim()}» به‌روزرسانی شد.`);
      } else {
        idempotencyKey.current ??= createIdempotencyKey('catalog-category');
        saved = { ...(await createCategory({
          ...image, ...seo, seoIntro, seoBodyHtml: editorRef.current?.getValue() ?? seoBodyHtml, seoFaq, name: name.trim(),
          slug: slug.trim(),
          ...(guides.length ? { guides: guideInputs(guides) } : {}),
          ...(parentId ? { parentId } : {}),
        }, idempotencyKey.current)).category, productCount: 0 };
        feedback.success(`دسته‌بندی «${name.trim()}» ساخته شد.`);
      }
      idempotencyKey.current = null;
      onSaved(saved);
      onClose();
    } catch (error) {
      setSubmitError(
        error instanceof ApiClientError
          ? error.message
          : 'ذخیرهٔ دسته‌بندی ناموفق بود؛ دوباره تلاش کنید.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onClose={submitting ? undefined : () => { idempotencyKey.current = null; onClose(); }} fullWidth maxWidth="sm" aria-labelledby="category-dialog-title">
      <DialogTitle id="category-dialog-title">{category ? 'ویرایش دسته‌بندی' : 'دسته‌بندی جدید'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          {submitError ? <Alert severity="error">{submitError}</Alert> : null}
          <FormField
            label="نام دسته‌بندی"
            required
            htmlFor="category-name"
            error={Boolean(errors.name)}
            errorText={errors.name}
          >
            <TextField
              id="category-name"
              size="small"
              disabled={submitting}
              autoFocus
              value={name}
              onChange={(event) => { idempotencyKey.current = null; setName(event.target.value); }}
            />
          </FormField>
          <FormField
            label="شناسهٔ یکتا (Slug)"
            required
            htmlFor="category-slug"
            helperText="نمونه: door-locks"
            error={Boolean(errors.slug)}
            errorText={errors.slug}
          >
            <TextField
              id="category-slug"
              size="small"
              disabled={submitting}
              dir="ltr"
              value={slug}
              onChange={(event) => { idempotencyKey.current = null; setSlug(event.target.value.toLocaleLowerCase('en-US').replace(/\s+/g, '-')); }}
            />
          </FormField>
          <FormField label="دستهٔ والد" htmlFor="category-parent" helperText="خالی یعنی دستهٔ ریشه">
            <Select
              id="category-parent"
              size="small"
              disabled={submitting}
              displayEmpty
              value={parentId}
              inputProps={{ 'aria-label': 'دستهٔ والد' }}
              onChange={(event) => { idempotencyKey.current = null; setParentId(String(event.target.value)); }}
            >
              <MenuItem value="">بدون والد</MenuItem>
              {parentOptions.map((item) => (
                <MenuItem key={item.id} value={item.id}>
                  {paths.get(item.id) ?? item.name}
                </MenuItem>
              ))}
            </Select>
          </FormField>
          <CatalogImageFields value={image} disabled={submitting} onChange={value => { idempotencyKey.current = null; setImage(value); }} />
          <TextField label="معرفی کوتاه دسته" value={seoIntro} disabled={submitting} multiline minRows={2} onChange={event => { idempotencyKey.current = null; setSeoIntro(event.target.value); }} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <SeoMetadataEditor value={seo} onChange={value => { idempotencyKey.current = null; setSeo(value); }} automaticTitle={name || 'نام دسته'} automaticDescription={`کالاهای ${name || 'دسته'} در ایرانی یراق؛ مشاهدهٔ مشخصات و قیمت محصولات منتشرشده.`} path={`/categories/${slug || 'category'}`} disabled={submitting} />
          {!category && <CategoryGuidePicker value={guides} disabled={submitting} onChange={next => { idempotencyKey.current = null; setGuides(next); }} />}
          {!seoBodyLoading && <RichTextEditor ref={editorRef} value={seoBodyHtml} onChange={value => { idempotencyKey.current = null; setSeoBodyHtml(value); }} disabled={submitting} ariaLabel="راهنمای خرید دسته‌بندی" height={260} />}
          <Stack spacing={1}>
            {seoFaq.map((item, index) => <Stack key={index} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
              <TextField label={`پرسش ${index + 1}`} value={item.question} disabled={submitting} onChange={event => { idempotencyKey.current = null; setSeoFaq(current => current.map((entry, position) => position === index ? { ...entry, question: event.target.value } : entry)); }} slotProps={{ htmlInput: { maxLength: 200 } }} />
              <TextField label={`پاسخ ${index + 1}`} value={item.answer} disabled={submitting} multiline minRows={2} onChange={event => { idempotencyKey.current = null; setSeoFaq(current => current.map((entry, position) => position === index ? { ...entry, answer: event.target.value } : entry)); }} slotProps={{ htmlInput: { maxLength: 1000 } }} />
              <Button size="small" color="error" disabled={submitting} onClick={() => { idempotencyKey.current = null; setSeoFaq(current => current.filter((_, position) => position !== index)); }}>حذف پرسش</Button>
            </Stack>)}
            <Button size="small" disabled={submitting || seoFaq.length >= 12} onClick={() => { idempotencyKey.current = null; setSeoFaq(current => [...current, { question: '', answer: '' }]); }}>افزودن پرسش رایج</Button>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
          <Button type="button" disabled={submitting} onClick={() => { idempotencyKey.current = null; onClose(); }} color="inherit">
          انصراف
        </Button>
        <Button type="submit" variant="contained" disabled={submitting || seoBodyLoading} onClick={(e) => void submit(e)}>
          {submitting ? 'در حال ذخیره…' : category ? 'ذخیرهٔ تغییرات' : 'ساخت دسته‌بندی'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
