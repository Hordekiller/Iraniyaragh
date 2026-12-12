'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Button, Chip, FormControlLabel, MenuItem, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import type { MarketplaceChannel, ProductListResponse, SalesChannelOnboarding, SalesChannelSettingView, SalesChannelSettingsInput } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { canManageSettings } from '@/lib/settings/settings-permissions';

const path = '/settings/admin/sales-channels';
const marketplace: Record<MarketplaceChannel, { name: string; registration: string }> = {
  TOROB: { name: 'ترب', registration: 'https://panel.torob.com/' },
  EMALLS: { name: 'ایمالز', registration: 'https://emalls.ir/ShopRequest/' },
};
const states: Record<SalesChannelOnboarding, string> = {
  NOT_REGISTERED: 'هنوز ثبت‌نام نشده', SUBMITTED: 'درخواست ارسال شده', APPROVED: 'فروشگاه در سرویس تأیید شده',
  LIVE: 'محصولات در سرویس نمایش داده می‌شوند', PAUSED: 'همکاری متوقف شده',
};
type Sample = SalesChannelSettingView['samples'][number];
type Command = { key: string; body: SalesChannelSettingsInput };

export function SalesChannelsPage() {
  const { user, isRestoring } = useAuth();
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <Settings key={user?.userId} />;
}

function Settings() {
  const [rows, setRows] = useState<SalesChannelSettingView[]>([]);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void apiFetch<SalesChannelSettingView[]>(path, { token: getAccessToken(), signal: abort.signal }).then(({ data }) => {
      if (!abort.signal.aborted) { setRows(data); setError(false); }
    }, () => { if (!abort.signal.aborted) setError(true); });
    return () => abort.abort();
  }, [reload]);

  return <Stack spacing={2}>
    <PageHeader title="کانال‌های فروش" description="وضعیت ثبت فروشگاه، نمونه‌لینک‌های کاتالوگ و اندازه‌گیری ورودی ترب و ایمالز را تنظیم کنید." />
    {error && <Alert severity="error" action={<Button onClick={() => setReload(value => value + 1)}>تلاش دوباره</Button>}>دریافت کانال‌ها ممکن نشد.</Alert>}
    {!error && rows.length === 0 && <Typography role="status">در حال دریافت کانال‌های فروش…</Typography>}
    {rows.map(row => <ChannelCard key={`${row.channel}:${row.version}:${reload}`} initial={row}
      reload={() => setReload(value => value + 1)} />)}
  </Stack>;
}

function ChannelCard({ initial, reload }: Readonly<{ initial: SalesChannelSettingView; reload: () => void }>) {
  const [saved, setSaved] = useState(initial);
  const [onboarding, setOnboarding] = useState(initial.onboarding);
  const [reference, setReference] = useState(initial.merchantReference ?? '');
  const [tracking, setTracking] = useState(initial.trackingEnabled);
  const [samples, setSamples] = useState(initial.samples);
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<{ term: string; items: Sample[] }>();
  const [pending, setPending] = useState<Command | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const flight = useRef<AbortController | null>(null);
  const name = marketplace[initial.channel].name;
  const locked = busy || Boolean(pending) || stale;

  useEffect(() => {
    const abort = new AbortController();
    const term = search.trim();
    if (term.length < 2) return;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: term, perPage: '12' });
      void apiFetch<ProductListResponse['data']>(`/catalog/products?${params}`, { signal: abort.signal }).then(({ data: result }) => {
        if (!abort.signal.aborted) setOptions({ term, items: result.items.map(({ id, slug, name: productName }) => ({ id, slug, name: productName })) });
      }, () => { if (!abort.signal.aborted) setOptions(undefined); });
    }, 250);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [search]);
  useEffect(() => () => flight.current?.abort(), []);

  async function submit(command: Command) {
    if (flight.current) return;
    const abort = new AbortController();
    flight.current = abort;
    setBusy(true);
    setPending(command);
    setError('');
    setMessage('');
    try {
      const { data } = await apiFetch<SalesChannelSettingView>(`${path}/${initial.channel}`, {
        token: getAccessToken(), method: 'PUT', signal: abort.signal, body: command.body, headers: { 'Idempotency-Key': command.key },
      });
      if (abort.signal.aborted) return;
      setSaved(data);
      setSamples(data.samples);
      setPending(null);
      setMessage('تنظیمات کانال ذخیره شد.');
    } catch (cause) {
      if (abort.signal.aborted) return;
      if (cause instanceof ApiClientError && cause.code === 'STALE_VERSION') {
        setPending(null);
        setStale(true);
        setError('تنظیمات کانال تغییر کرده است. نسخهٔ تازه را دریافت کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.statusCode !== 429 && cause.statusCode !== 409) {
        setPending(null);
        setError(cause.code === 'AUTH_REAUTHENTICATION_REQUIRED' ? 'برای ذخیره، هویت ادمین را دوباره تأیید کنید.' :
          'تنظیمات پذیرفته نشد. شناسه و دسترسی کالاهای نمونه را بررسی کنید.');
      } else {
        setError('نتیجهٔ ذخیره تأیید نشد. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      flight.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  return <Paper variant="outlined" sx={{ p: 3 }}>
    <Stack spacing={2} component="section" aria-label={name}>
      <Typography component="h2" variant="h6">{name}</Typography>
      <Button component="a" href={marketplace[initial.channel].registration} target="_blank" rel="noopener noreferrer">ثبت فروشگاه در {name}</Button>
      <TextField select label="وضعیت ثبت‌نام در سرویس" value={onboarding} disabled={locked}
        helperText="وضعیت را پس از مشاهده در سرویس ثبت کنید."
        onChange={event => { setOnboarding(event.target.value as SalesChannelOnboarding); setMessage(''); }}>
        {Object.entries(states).map(([state, label]) => <MenuItem value={state} key={state}>{label}</MenuItem>)}
      </TextField>
      <TextField label="شناسهٔ عمومی فروشگاه" value={reference} disabled={locked}
        slotProps={{ htmlInput: { maxLength: 120 } }}
        onChange={event => { setReference(event.target.value); setMessage(''); }} />
      <FormControlLabel label="اندازه‌گیری سفارش‌های ورودی با رضایت مشتری"
        control={<Switch disabled={locked} checked={tracking} onChange={(_, checked) => { setTracking(checked); setMessage(''); }} />} />
      <Autocomplete options={options?.term === search.trim() ? options.items.filter(option => !samples.some(sample => sample.id === option.id)) : []}
        filterOptions={visible => visible} value={null} disabled={locked || samples.length >= 12}
        inputValue={search} onInputChange={(_, value) => { setSearch(value); if (value.trim().length < 2) setOptions(undefined); }}
        getOptionLabel={option => option.name} isOptionEqualToValue={(a, b) => a.id === b.id}
        renderInput={params => <TextField {...params} label="افزودن نمونه از کاتالوگ" />}
        onChange={(_, option) => { if (option) { setSamples(current => [...current, option]); setMessage(''); } }} />
      {saved.sampleProductIds.length > saved.samples.length &&
        <Alert severity="warning">بعضی کالاهای نمونه دیگر عمومی نیستند. انتخاب‌های فعلی را بررسی و دوباره ذخیره کنید.</Alert>}
      {samples.length > 0 && <Stack direction="row" gap={1} flexWrap="wrap" aria-label="لینک‌های نمونه">
        {samples.map(sample => <Chip key={sample.id} label={<a href={`/products/${encodeURIComponent(sample.slug)}`} target="_blank" rel="noopener noreferrer">{sample.name}</a>}
          onDelete={locked ? undefined : () => { setSamples(current => current.filter(item => item.id !== sample.id)); setMessage(''); }} />)}
      </Stack>}
      {error && <Alert severity="error">{error}</Alert>}
      {message && <Alert severity="success">{message}</Alert>}
      {stale ? <Button onClick={reload}>دریافت دوبارهٔ تنظیمات</Button> : pending ?
        <Button disabled={busy} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
        <Button variant="contained" disabled={busy} onClick={() => void submit({
          key: `sales-channel-${randomUuid()}`, body: { expectedVersion: saved.version, onboarding,
            merchantReference: reference.trim() || null, trackingEnabled: tracking, sampleProductIds: samples.map(sample => sample.id) },
        })}>ذخیره تنظیمات {name}</Button>}
    </Stack>
  </Paper>;
}
