'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, FormControlLabel, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import type { CommerceAlertSettings } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { canManageSettings } from '@/lib/settings/settings-permissions';

const path = '/notifications/commerce/admin';
type Command = { key: string; input: Omit<CommerceAlertSettings, 'version'> & { expectedVersion: number } };

export function CommerceAlertSettingsPage() {
  const { user } = useAuth();
  const allowed = canManageSettings(user);
  const [settings, setSettings] = useState<CommerceAlertSettings | null>(null);
  const [delay, setDelay] = useState('');
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<Command | null>(null);
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    const abort = new AbortController();
    void apiFetch<{ settings: CommerceAlertSettings }>(path, { token: getAccessToken(), signal: abort.signal })
      .then(({ data }) => {
        if (abort.signal.aborted) return;
        setSettings(data.settings);
        setDelay(data.settings.cartDelayMinutes?.toString() ?? '');
        setStale(false);
      }).catch(() => { if (!abort.signal.aborted) setError('دریافت تنظیمات اعلان ممکن نشد.'); });
    return () => abort.abort();
  }, [allowed, reload]);

  async function submit(command: Command) {
    setPending(command);
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const { data } = await apiFetch<{ settings: CommerceAlertSettings }>(path, {
        token: getAccessToken(), method: 'PUT', body: command.input, headers: { 'Idempotency-Key': command.key },
      });
      setSettings(data.settings);
      setDelay(data.settings.cartDelayMinutes?.toString() ?? '');
      setPending(null);
      setSaved(true);
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'STALE_VERSION') {
        setPending(null);
        setStale(true);
        setError('تنظیمات تغییر کرده است. نسخهٔ تازه را دریافت کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.statusCode !== 409 && cause.statusCode !== 429) {
        setPending(null);
        setError('ذخیرهٔ تنظیمات پذیرفته نشد. دسترسی و نشست ادمین را بررسی کنید.');
      } else {
        setError('نتیجهٔ ذخیره تأیید نشد. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (!allowed) return <Alert severity="warning">مجوز مدیریت تنظیمات لازم است.</Alert>;
  const delayValue = delay.trim() ? Number(delay) : null;
  const valid = delayValue === null || (Number.isInteger(delayValue) && delayValue >= 15 && delayValue <= 43200);
  const locked = saving || Boolean(pending) || stale;

  return <Stack spacing={2}>
    <PageHeader title="اعلان‌های فروشگاه" description="یادآوری‌ها در صندوق اعلان حساب مشتری نمایش داده می‌شوند. پیامک تنها در صورت آمادگی سرویس و رضایت جداگانهٔ خبرنامه و انتخاب خود مشتری برای همان اعلان ارسال می‌شود." />
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">تنظیمات اعلان ذخیره شد.</Alert>}
    {error && (!settings || stale) && <Button onClick={() => {
      setError('');
      setReload(value => value + 1);
    }}>دریافت دوبارهٔ تنظیمات</Button>}
    {!settings && !error && <Typography role="status">در حال دریافت تنظیمات…</Typography>}
    {settings && <Paper variant="outlined" sx={{ p: 3 }}><Stack spacing={2}>
      <FormControlLabel label="اعلان موجود شدن کالا" control={<Switch checked={settings.stockEnabled} disabled={locked}
        onChange={(_, stockEnabled) => { setSettings({ ...settings, stockEnabled }); setSaved(false); }} />} />
      <FormControlLabel label="اعلان کاهش قیمت کالا" control={<Switch checked={settings.priceEnabled} disabled={locked}
        onChange={(_, priceEnabled) => { setSettings({ ...settings, priceEnabled }); setSaved(false); }} />} />
      <TextField type="number" label="زمان انتظار یادآوری سبد، به دقیقه" helperText="خالی یعنی یادآوری سبد غیرفعال است."
        disabled={locked} value={delay} error={!valid} onChange={event => { setDelay(event.target.value); setSaved(false); }} />
      {pending ? <Button disabled={saving} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
        <Button variant="contained" disabled={!valid || locked} onClick={() => void submit({
          key: `commerce-alerts-${crypto.randomUUID()}`,
          input: { expectedVersion: settings.version, stockEnabled: settings.stockEnabled, priceEnabled: settings.priceEnabled, cartDelayMinutes: delayValue },
        })}>ذخیرهٔ قواعد اعلان</Button>}
    </Stack></Paper>}
  </Stack>;
}
