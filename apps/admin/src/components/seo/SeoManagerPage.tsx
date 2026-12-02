'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, MenuItem, Select, Stack, Typography } from '@mui/material';
import type { SeoPageRecord } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth/AuthProvider';
import { listSeoPages, updateSeoPage } from '@/lib/seo/seo-api';
import { SeoMetadataEditor, seoDraft, type SeoDraft } from './SeoMetadataEditor';
import { SeoAuditPanel } from './SeoAuditPanel';
import { StorefrontAssetPicker } from '@/components/settings/StorefrontAssetPicker';

const staticPages: Array<{ key: string; label: string; path: string }> = [
  { key: 'home', label: 'صفحهٔ اصلی', path: '/' },
  { key: 'shop', label: 'فروشگاه', path: '/shop' },
  { key: 'catalog', label: 'کاتالوگ', path: '/catalog' },
  { key: 'categories', label: 'فهرست دسته‌ها', path: '/categories' },
  { key: 'custom-doors', label: 'سفارش ساخت درب', path: '/custom-doors' },
  { key: 'about', label: 'دربارهٔ ما', path: '/about' },
  { key: 'contact', label: 'تماس با ما', path: '/contact' },
  { key: 'help', label: 'مرکز راهنما', path: '/help' },
  { key: 'blog', label: 'فهرست مقاله‌ها', path: '/blog' },
  { key: 'privacy', label: 'حریم خصوصی (بدون نمایه‌سازی)', path: '/policies/privacy' },
  { key: 'terms', label: 'قوانین فروش (بدون نمایه‌سازی)', path: '/policies/terms' },
];
const helpSlugs = ['login', 'find-products', 'cart', 'checkout', 'payment', 'orders', 'custom-doors', 'account', 'invoices-credit', 'returns-support', 'troubleshooting'];
const pages = [...staticPages, ...helpSlugs.map(slug => ({ key: `help-${slug}`, label: `راهنمای ${slug}`, path: `/help/${slug}` }))];

export function SeoManagerPage() {
  const { user } = useAuth();
  const canRead = Boolean(user?.permissions.includes('catalog.read'));
  const canWrite = Boolean(user?.permissions.includes('catalog.write'));
  const [rows, setRows] = useState<SeoPageRecord[]>([]);
  const [selected, setSelected] = useState('home');
  const [draftEdit, setDraftEdit] = useState<{ key: string; version: number; value: SeoDraft } | null>(null);
  const [imageEdit, setImageEdit] = useState<{ key: string; version: number; value: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  useEffect(() => {
    if (!canRead) { setLoading(false); return; }
    const controller = new AbortController();
    listSeoPages(controller.signal).then(items => { if (!controller.signal.aborted) setRows(items); }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'بارگیری تنظیمات SEO ناموفق بود.'); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [canRead]);
  const row = rows.find(item => item.key === selected);
  const page = useMemo(() => pages.find(item => item.key === selected) ?? pages[0]!, [selected]);
  const draft = row && draftEdit?.key === selected && draftEdit.version === row.version ? draftEdit.value : seoDraft(row);
  const imageAssetId = row && imageEdit?.key === selected && imageEdit.version === row.version ? imageEdit.value : row?.seoImageAssetId ?? null;
  function changeDraft(value: SeoDraft) {
    if (!row) return;
    setDraftEdit({ key: selected, version: row.version, value });
    setSuccess(false);
  }
  function changeImage(value: string | null) {
    if (!row) return;
    setImageEdit({ key: selected, version: row.version, value });
    setSuccess(false);
  }
  async function save() {
    if (!row) return;
    setSaving(true); setError(null); setSuccess(false);
    try {
      const updated = await updateSeoPage(selected, { ...draft, seoImageAssetId: imageAssetId, expectedVersion: row.version });
      setRows(current => current.map(item => item.key === selected ? updated : item));
      setSuccess(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'ذخیرهٔ تنظیمات ناموفق بود.'); }
    finally { setSaving(false); }
  }
  return <Stack spacing={3}>
    <PageHeader title="مدیریت SEO" eyebrow="محتوا" description="متادیتای صفحه‌های عمومی، کالاها، دسته‌ها و برندها را از یک‌جا مدیریت کنید. قوانین canonical و نمایه‌سازی در مسیرهای فنی محافظت شده‌اند." />
    {!canRead ? <Alert severity="error">مجوز مشاهدهٔ کاتالوگ لازم است.</Alert> : <>
      <Card variant="outlined"><CardContent><Stack spacing={2}>
        <Typography fontWeight={800}>محتوای کاتالوگ</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          <Button component={Link} href="/catalog" variant="outlined">SEO کالاها</Button>
          <Button component={Link} href="/catalog/categories" variant="outlined">SEO دسته‌ها</Button>
          <Button component={Link} href="/catalog/brands" variant="outlined">SEO برندها</Button>
          {user?.permissions.includes('blog.read') && <Button component={Link} href="/blog" variant="outlined">SEO مقاله‌ها</Button>}
        </Box>
      </Stack></CardContent></Card>
      <SeoAuditPanel canRead={canRead} canWrite={canWrite} />
      <Card variant="outlined"><CardContent><Stack spacing={2}>
        <Typography fontWeight={800}>صفحه‌های عمومی</Typography>
        {loading ? <Typography role="status">در حال بارگیری…</Typography> : null}
        {error && <Alert severity="error">{error}</Alert>}
        {success && <Alert severity="success">متادیتای صفحه ذخیره شد.</Alert>}
        <Select value={selected} onChange={event => { setSelected(event.target.value); setDraftEdit(null); setImageEdit(null); setSuccess(false); setError(null); }} inputProps={{ 'aria-label': 'انتخاب صفحه برای SEO' }}>
          {pages.map(item => <MenuItem key={item.key} value={item.key}>{item.label}</MenuItem>)}
        </Select>
        {row && <SeoMetadataEditor value={draft} onChange={changeDraft} automaticTitle={page.label} automaticDescription={`اطلاعات ${page.label} در ایرانی یراق`} path={page.path} disabled={!canWrite || saving} />}
        {row && <StorefrontAssetPicker label="تصویر اشتراک‌گذاری صفحه" alt={draft.seoOgTitle || draft.seoTitle || page.label} value={imageAssetId} disabled={!canWrite || saving} onChange={changeImage} />}
        {row && canWrite && <Button variant="contained" onClick={() => void save()} disabled={saving || (JSON.stringify(draft) === JSON.stringify(seoDraft(row)) && imageAssetId === row.seoImageAssetId)}>ذخیرهٔ صفحه</Button>}
        <Typography variant="caption" color="text.secondary">پیش‌نمایش تقریبی است. متن خودکار واقعی از محتوای همان صفحه در فروشگاه ساخته می‌شود.</Typography>
      </Stack></CardContent></Card>
    </>}
  </Stack>;
}
