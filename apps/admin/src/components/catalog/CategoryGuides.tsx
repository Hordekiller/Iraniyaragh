'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, TextField, Typography } from '@mui/material';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { CategoryGuideOptionsResponse, CategoryGuideSelection, CategorySummary } from '@iranyaragh/contracts';
import { getCategorySeo, searchCategoryGuides, updateCategory } from '@/lib/catalog/catalog-api';
import { useFeedback } from '@/components/ui/FeedbackProvider';

export function guideInputs(value: CategoryGuideSelection[]) {
  return value.map(({ postId, label }) => ({ postId, label: label?.trim() || null }));
}

type PickerProps = {
  value: CategoryGuideSelection[];
  onChange: (next: CategoryGuideSelection[]) => void;
  disabled: boolean;
};

export function CategoryGuidePicker({ value, onChange, disabled }: PickerProps) {
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [active, setActive] = useState(false);
  const [result, setResult] = useState<CategoryGuideOptionsResponse['data'] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setResult(null);
    setFailed(false);
    const timer = setTimeout(() => {
      searchCategoryGuides(term.trim(), page, controller.signal)
        .then(data => { if (!controller.signal.aborted) setResult(data); })
        .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, term, page, retry]);

  function move(index: number, target: number) {
    const next = [...value];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  return <Stack spacing={1.5} dir="rtl">
    <Typography variant="subtitle2">مقاله‌های مرتبط ({value.length.toLocaleString('fa-IR')} از ۲۴)</Typography>
    <TextField size="small" label="جست‌وجوی مقاله‌های منتشرشده" value={term} disabled={disabled}
      helperText="عنوان یا شناسهٔ نشانی مقاله را وارد کنید." slotProps={{ htmlInput: { maxLength: 80 } }}
      onFocus={() => setActive(true)} onChange={event => { setActive(true); setTerm(event.target.value); setPage(1); }} />
    {active && <Stack spacing={0.5}>
      {failed ? <Alert severity="error" action={<Button onClick={() => setRetry(n => n + 1)}>تلاش دوباره</Button>}>جست‌وجوی مقاله‌ها ناموفق بود.</Alert>
        : <Typography role="status" variant="caption">{!result ? 'در حال جست‌وجو…' : result.items.length ? 'نتایج جست‌وجو' : 'مقاله‌ای یافت نشد.'}</Typography>}
      {result?.items.map(post => <Button key={post.id} sx={{ justifyContent: 'flex-start', overflowWrap: 'anywhere' }}
        disabled={disabled || value.length >= 24 || value.some(item => item.postId === post.id)}
        onClick={() => onChange([...value, { postId: post.id, post }])}>
        افزودن {post.title} <bdi dir="ltr">({post.slug})</bdi>
      </Button>)}
      <Stack direction="row">
        {page > 1 && <Button onClick={() => setPage(page - 1)}>نتایج قبلی</Button>}
        {result?.hasMore && <Button onClick={() => setPage(page + 1)}>نتایج بعدی</Button>}
        <Button onClick={() => setActive(false)}>بستن نتایج</Button>
      </Stack>
    </Stack>}
    {value.map(({ postId, post, label }, index) => {
      const name = post?.title ?? 'مقالهٔ غیرفعال';
      const description = `${index + 1} ـ ${name}`;
      return <Stack key={postId} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
        <Stack direction="row" alignItems="center">
          <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}>{description}</Typography>
          <IconButton aria-label={`بالاتر بردن ${description}`} disabled={disabled || index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={18} /></IconButton>
          <IconButton aria-label={`پایین‌تر بردن ${description}`} disabled={disabled || index === value.length - 1} onClick={() => move(index, index + 1)}><ArrowDown size={18} /></IconButton>
          <IconButton color="error" aria-label={`حذف از فهرست ${description}`} disabled={disabled} onClick={() => onChange(value.filter(item => item.postId !== postId))}><Trash2 size={18} /></IconButton>
        </Stack>
        {!post && <Typography variant="caption">تا زمان انتشار دوباره در فروشگاه نمایش داده نمی‌شود.</Typography>}
        <TextField size="small" label={`متن لینک ${index + 1}`} value={label ?? ''} disabled={disabled}
          slotProps={{ htmlInput: { maxLength: 160 } }} helperText="برای نمایش عنوان خود مقاله، خالی بگذارید."
          onChange={event => onChange(value.map(item => item.postId === postId ? { ...item, label: event.target.value } : item))} />
      </Stack>;
    })}
  </Stack>;
}

export function CategoryGuidesDialog({ category, onClose }: { category: CategorySummary; onClose: () => void }) {
  const feedback = useFeedback();
  const [guides, setGuides] = useState<CategoryGuideSelection[] | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getCategorySeo(category.id, controller.signal)
      .then(data => {
        if (!Array.isArray(data.guides)) throw new Error('Missing category guides');
        if (!controller.signal.aborted) setGuides(data.guides);
      })
      .catch(() => { if (!controller.signal.aborted) setError('بارگیری مقاله‌های دسته ناموفق بود. پنجره را دوباره باز کنید.'); });
    return () => controller.abort();
  }, [category.id]);

  async function save() {
    if (!guides || saving) return;
    setSaving(true);
    setError('');
    try {
      await updateCategory(category.id, { guides: guideInputs(guides) });
      feedback.success('مقاله‌های مرتبط ذخیره شدند.');
      onClose();
    } catch {
      setError('ذخیره تأیید نشد. فهرست را دوباره باز کنید و وضعیت انتشار مقاله‌ها را بررسی کنید.');
      setSaving(false);
    }
  }

  return <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="category-guides-dialog">
    <DialogTitle id="category-guides-dialog">مقاله‌های مرتبط با {category.name}</DialogTitle>
    <DialogContent>
      {error && <Alert severity="error">{error}</Alert>}
      {guides ? <CategoryGuidePicker value={guides} onChange={setGuides} disabled={saving} /> : !error && <span role="status">در حال دریافت…</span>}
    </DialogContent>
    <DialogActions>
      <Button disabled={saving} onClick={onClose}>انصراف</Button>
      <Button variant="contained" disabled={!guides || saving} onClick={() => void save()}>ذخیرهٔ مقاله‌ها</Button>
    </DialogActions>
  </Dialog>;
}
