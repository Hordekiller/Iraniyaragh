'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { PAGE_INTROS, type PageIntroCommand, type PageIntroKey, type PageIntroState } from '@iranyaragh/contracts';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { getAccessToken } from '@/lib/auth/token-store';

const labels: Record<PageIntroKey, string> = {
  terms: 'قوانین و شرایط فروش', help: 'مرکز راهنما', 'help-checkout': 'راهنمای تکمیل سفارش و ارسال',
  'help-payment': 'راهنمای پرداخت', 'help-returns-support': 'راهنمای مرجوعی و گارانتی',
  about: 'دربارهٔ فروشگاه', contact: 'تماس و پشتیبانی',
  'help-find-products': 'معرفی راهنمای انتخاب کالا',
  'help-compare-wishlist': 'معرفی راهنمای مقایسه و علاقه‌مندی‌ها',
  'help-find-products-faq-answer': 'پاسخ پرسش جستجوی بدون نتیجه',
  'help-compare-wishlist-body': 'راهنمای ذخیره کالا برای بعد',
};

export function PageIntroPanel() {
  const { user, isRestoring } = useAuth();
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <PageSelector key={user?.userId} />;
}

function PageSelector() {
  const [page, setPage] = useState<PageIntroKey | ''>('');
  return <Paper sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
    <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h6" component="h1">متن آغازین صفحه‌های عمومی</Typography>
      <Typography>فقط متن کوتاه معرفی یا راهنمای انتخاب‌شده را بنویسید. شرایط فروش، حقوق مشتری، زمان تحویل، هزینه و راه‌های تماس را در این متن تغییر ندهید.</Typography>
      <TextField select label="صفحهٔ عمومی" value={page} onChange={event => setPage(event.target.value as PageIntroKey)}>
        {Object.entries(labels).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
      </TextField>
      {page && <IntroEditor key={page} page={page} />}
    </Stack>
  </Paper>;
}

function IntroEditor({ page }: { page: PageIntroKey }) {
  const path = '/catalog/admin/page-intros/' + page;
  const fallback = PAGE_INTROS[page];
  const [state, setState] = useState<PageIntroState | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [source, setSource] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<PageIntroState>(path, { token: getAccessToken(), signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setText(data.draft);
        setState(data);
      })
      .catch(() => { if (!controller.signal.aborted) setError('بارگیری متن ناموفق بود.'); });
    return () => controller.abort();
  }, [path, reload]);

  function refresh() {
    setConfirmed(false);
    setState(null);
    setSource(null);
    setError('');
    setReload(n => n + 1);
  }

  async function submit(body: PageIntroCommand) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch<{ version: number }>(path, { token: getAccessToken(), method: 'PUT', body });
      refresh();
    } catch (cause) {
      const code = cause instanceof ApiClientError ? cause.code : '';
      setError(code === 'STALE_VERSION' ? 'نسخه تغییر کرده است. متن خود را کپی کنید و نسخهٔ جدید را بازخوانی کنید.'
        : code === 'AUTH_REAUTHENTICATION_REQUIRED' ? 'ابتدا هویت خود را دوباره تأیید کنید.'
        : code === 'INVALID_REQUEST' ? 'متن فارسی کوتاه و بدون عدد، پیوند، قیمت یا وعدهٔ ارسال بنویسید.'
        : 'نتیجه تأیید نشد. پیش از ادامه وضعیت را بازخوانی کنید.');
    } finally { setBusy(false); setConfirmed(false); }
  }

  const preview = text ?? fallback;
  return <>
    {error && <Alert severity="error">{error}</Alert>}
    {!state && !error && <Typography role="status">در حال بارگیری…</Typography>}
    {state && <>
      <Typography>متن عمومی فعلی</Typography>
      <Typography variant="caption">نسخهٔ ویرایش {state.version}</Typography>
      <Typography>{state.published ?? fallback}</Typography>
      <TextField multiline minRows={3} label="پیش‌نویس معرفی" value={preview} disabled={busy}
        helperText="تا ۳۰۰ نویسهٔ فارسی، بدون عدد و پیوند. پیش از تغییر صفحه پیش‌نویس را ذخیره کنید."
        onChange={event => { setText(event.target.value); setSource(null); setConfirmed(false); }} />
      <Typography variant="subtitle2">پیش‌نمایش متن</Typography>
      <Typography dir="rtl">{preview}</Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
        <Button disabled={busy} onClick={() => { setText(null); setSource(null); setConfirmed(false); }}>انتخاب متن پیش‌فرض</Button>
        <Button disabled={busy || text === state.draft || !preview.trim() || preview.length > 300}
          onClick={() => void submit(source !== null ? { action: 'restore', source, expectedVersion: state.version } : { action: 'draft', expectedVersion: state.version, text: text?.trim() ?? null })}>ذخیرهٔ پیش‌نویس</Button>
        <Button variant="contained" disabled={busy || state.draft !== text || state.published === text}
          onClick={() => confirmed ? void submit({ action: 'publish', expectedVersion: state.version }) : setConfirmed(true)}>
          {confirmed ? 'تأیید انتشار همین نسخه' : 'انتشار پیش‌نویس'}</Button>
      </Stack>
      {confirmed && <Alert severity="warning">این متن برای همه نمایش داده می‌شود. تطابق آن با مقررات و خدمات فروشگاه را تأیید کنید.</Alert>}
      <Typography variant="subtitle2">آخرین انتشارها</Typography>
      {state.history.map(row => <div key={row.version}>
        <Typography>{new Date(row.createdAt).toLocaleString('fa-IR')} — {row.published ?? fallback}</Typography>
        <Button disabled={busy} onClick={() => { setText(row.published); setSource(row.version); setConfirmed(false); }}>انتخاب نسخهٔ {row.version} برای پیش‌نویس</Button>
      </div>)}
    </>}
    <Button disabled={busy} onClick={refresh}>بازخوانی نسخهٔ سرور</Button>
  </>;
}
