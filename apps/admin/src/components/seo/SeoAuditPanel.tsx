'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Select, Stack, TextField, Typography } from '@mui/material';
import type { SeoAuditKind, SeoAuditIssue, SeoAuditResponse, SeoBulkField, SeoBulkInput, SeoBulkMode, SeoBulkPreviewResponse } from '@iranyaragh/contracts';
import { applySeoBulk, getSeoAudit, previewSeoBulk } from '@/lib/seo/seo-api';
import { createIdempotencyKey } from '@/lib/catalog/catalog-api';

const issueLabels: Record<SeoAuditIssue, string> = {
  automatic_title: 'عنوان خودکار نیازمند بازبینی',
  automatic_description: 'توضیح خودکار نیازمند بازبینی',
  missing_content: 'محتوای اصلی یا راهنمای خرید ثبت نشده',
  missing_alt: 'تصویر دارای متن جایگزین نیست',
  duplicate_title: 'عنوان دستی تکراری',
  duplicate_description: 'توضیح دستی تکراری',
};
const kindLabels: Record<SeoAuditKind, string> = { products: 'کالاها', categories: 'دسته‌ها', brands: 'برندها', blog: 'مقاله‌ها' };
const issues = Object.keys(issueLabels) as SeoAuditIssue[];
const kinds = Object.keys(kindLabels) as SeoAuditKind[];

function editHref(kind: SeoAuditKind, id: string) {
  if (kind === 'products') return `/catalog/products/${encodeURIComponent(id)}`;
  if (kind === 'categories') return `/catalog/categories?edit=${encodeURIComponent(id)}`;
  if (kind === 'brands') return `/catalog/brands?edit=${encodeURIComponent(id)}`;
  return `/blog/${encodeURIComponent(id)}`;
}

export function SeoAuditPanel({ canRead, canWrite }: { canRead: boolean; canWrite: boolean }) {
  const [kind, setKind] = useState<SeoAuditKind>('products');
  const [issue, setIssue] = useState<SeoAuditIssue>('automatic_title');
  const [page, setPage] = useState(1);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<SeoAuditResponse['data'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkMode, setBulkMode] = useState<SeoBulkMode>('generate');
  const [bulkFields, setBulkFields] = useState<SeoBulkField[]>(['seoTitle', 'seoDescription']);
  const [bulkPreview, setBulkPreview] = useState<SeoBulkPreviewResponse['data'] | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const bulkKey = useRef<string | null>(null);
  useEffect(() => {
    if (!canRead) return;
    const controller = new AbortController();
    setLoading(true); setError(null);
    getSeoAudit({ kind, issue, page, search }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'ممیزی SEO ناموفق بود.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [canRead, kind, issue, page, search, reloadKey]);
  useEffect(() => { setSelectedIds([]); setBulkPreview(null); setBulkError(null); bulkKey.current = null; }, [kind, issue, page, search]);
  useEffect(() => { setBulkPreview(null); bulkKey.current = null; }, [selectedIds]);
  const bulkInput: SeoBulkInput | null = kind === 'blog' ? null : { kind, mode: bulkMode, ids: selectedIds, fields: bulkFields };
  async function previewBulk() {
    if (!bulkInput || selectedIds.length === 0 || bulkFields.length === 0) return;
    setBulkBusy(true); setBulkError(null); bulkKey.current = null;
    try { setBulkPreview(await previewSeoBulk(bulkInput)); }
    catch (reason) { setBulkError(reason instanceof Error ? reason.message : 'پیش‌نمایش گروهی ناموفق بود.'); }
    finally { setBulkBusy(false); }
  }
  async function applyBulk() {
    if (!bulkPreview || !bulkInput) return;
    setBulkBusy(true); setBulkError(null);
    bulkKey.current ??= createIdempotencyKey('seo-bulk');
    try {
      await applySeoBulk({ ...bulkInput, previewDigest: bulkPreview.previewDigest }, bulkKey.current);
      setBulkPreview(null); setSelectedIds([]); setReloadKey(value => value + 1); bulkKey.current = null;
    } catch (reason) { setBulkError(reason instanceof Error ? reason.message : 'اعمال گروهی ناموفق بود؛ پیش‌نمایش را تازه کنید.'); }
    finally { setBulkBusy(false); }
  }
  return <Card variant="outlined"><CardContent><Stack spacing={2}>
    <Typography variant="h6" fontWeight={800}>ممیزی درخواستی کاتالوگ</Typography>
    <Alert severity="info">این موارد از پایگاه‌داده در لحظهٔ درخواست بررسی می‌شوند. «خودکار» خطای نمایه‌سازی نیست؛ برای بازبینی تحریری نمایش داده می‌شود. خطاهای لینک و خزش خارجی در این بخش محاسبه نمی‌شوند.</Alert>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      <Select size="small" value={kind} onChange={event => { setKind(event.target.value as SeoAuditKind); setPage(1); }} inputProps={{ 'aria-label': 'نوع محتوا' }}>
        {kinds.map(value => <MenuItem key={value} value={value}>{kindLabels[value]}</MenuItem>)}
      </Select>
      <Select size="small" value={issue} onChange={event => { setIssue(event.target.value as SeoAuditIssue); setPage(1); }} inputProps={{ 'aria-label': 'نوع مسئلهٔ SEO' }}>
        {issues.map(value => <MenuItem key={value} value={value}>{issueLabels[value]}</MenuItem>)}
      </Select>
      <TextField size="small" label="جستجو در نام" value={searchDraft} onChange={event => setSearchDraft(event.target.value)} slotProps={{ htmlInput: { maxLength: 100 } }} />
      <Button variant="outlined" onClick={() => { setSearch(searchDraft.trim()); setPage(1); }}>جستجو</Button>
    </Box>
    {data && <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {issues.map(value => <Button key={value} size="small" variant={value === issue ? 'contained' : 'outlined'} onClick={() => { setIssue(value); setPage(1); }}>{issueLabels[value]}: {data.counts[value]?.toLocaleString('fa-IR') ?? '—'}</Button>)}
    </Box>}
    {error && <Alert severity="error">{error}</Alert>}
    {loading ? <Typography role="status">در حال بررسی…</Typography> : data && <>
      <Typography variant="caption" color="text.secondary">منبع: پایگاه‌داده · زمان بررسی: {new Date(data.checkedAt).toLocaleString('fa-IR')} · {data.meta.total.toLocaleString('fa-IR')} مورد</Typography>
      {data.items.length === 0 ? <Typography>موردی برای این فیلتر پیدا نشد.</Typography> : <Stack spacing={1}>
        {data.items.map(item => <Box key={item.id} sx={{ p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 2, display: 'flex', gap: 2, alignItems: 'center', justifyContent: 'space-between' }}>
          {canWrite && kind !== 'blog' && <Checkbox slotProps={{ input: { 'aria-label': `انتخاب ${item.name} برای عملیات گروهی` } }} checked={selectedIds.includes(item.id)} onChange={(_, checked) => setSelectedIds(current => checked ? [...current, item.id].slice(0, 25) : current.filter(id => id !== item.id))} />}
          <Box><Typography fontWeight={700}>{item.name}</Typography><Typography variant="caption" color="text.secondary">عنوان: {item.titleSource === 'manual' ? 'دستی' : 'خودکار'} · توضیح: {item.descriptionSource === 'manual' ? 'دستی' : 'خودکار'}</Typography></Box>
          <Button component={Link} href={editHref(kind, item.id)} size="small">ویرایش</Button>
        </Box>)}
      </Stack>}
      {canWrite && kind !== 'blog' && selectedIds.length > 0 && <Stack spacing={1}>
        <Typography fontWeight={700}>عملیات گروهی روی {selectedIds.length.toLocaleString('fa-IR')} مورد انتخاب‌شده</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
          <Select size="small" value={bulkMode} onChange={event => { setBulkMode(event.target.value as SeoBulkMode); setBulkPreview(null); }} inputProps={{ 'aria-label': 'نوع عملیات گروهی' }}><MenuItem value="generate">تولید فیلدهای خالی</MenuItem><MenuItem value="reset">بازگشت به متادیتای خودکار</MenuItem></Select>
          {(['seoTitle', 'seoDescription'] as const).map(field => <FormControlLabel key={field} label={field === 'seoTitle' ? 'عنوان' : 'توضیح'} control={<Checkbox checked={bulkFields.includes(field)} onChange={(_, checked) => { setBulkFields(current => checked ? [...current, field] : current.filter(item => item !== field)); setBulkPreview(null); }} />} />)}
          <Button variant="outlined" disabled={bulkBusy || bulkFields.length === 0} onClick={() => void previewBulk()}>پیش‌نمایش تغییرات</Button>
        </Box>
      </Stack>}
      {bulkError && <Alert severity="error">{bulkError}</Alert>}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
        <Button disabled={page <= 1} onClick={() => setPage(value => value - 1)}>صفحهٔ قبل</Button>
        <Typography>صفحهٔ {page.toLocaleString('fa-IR')} از {Math.max(1, data.meta.pages).toLocaleString('fa-IR')}</Typography>
        <Button disabled={page >= data.meta.pages} onClick={() => setPage(value => value + 1)}>صفحهٔ بعد</Button>
      </Box>
    </>}
    <Dialog open={Boolean(bulkPreview)} onClose={bulkBusy ? undefined : () => { setBulkPreview(null); bulkKey.current = null; }} fullWidth maxWidth="md">
      <DialogTitle>بازبینی عملیات گروهی SEO</DialogTitle>
      <DialogContent><Stack spacing={1} sx={{ mt: 1 }}>
        <Alert severity="warning">این تغییرها فقط پس از تأیید شما و با بررسی دوبارهٔ نسخه و دادهٔ فعلی به‌صورت یک تراکنش اعمال می‌شوند. عنوان و توضیح دستی در حالت تولید حفظ می‌شوند.</Alert>
        <Typography>{bulkPreview?.changedCount.toLocaleString('fa-IR') ?? 0} مورد تغییر می‌کند.</Typography>
        {bulkPreview?.proposals.map(item => <Box key={item.id} sx={{ p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}><Typography fontWeight={700}>{item.name}</Typography><Typography variant="body2">عنوان: {item.seoTitle || 'خودکار'} ← {item.nextTitle || 'خودکار'}</Typography><Typography variant="body2">توضیح: {item.seoDescription || 'خودکار'} ← {item.nextDescription || 'خودکار'}</Typography></Box>)}
        {bulkError && <Alert severity="error">{bulkError}</Alert>}
      </Stack></DialogContent>
      <DialogActions><Button disabled={bulkBusy} onClick={() => { setBulkPreview(null); bulkKey.current = null; }}>انصراف</Button><Button variant="contained" disabled={bulkBusy || !bulkPreview?.changedCount} onClick={() => void applyBulk()}>تأیید و اعمال</Button></DialogActions>
    </Dialog>
  </Stack></CardContent></Card>;
}
