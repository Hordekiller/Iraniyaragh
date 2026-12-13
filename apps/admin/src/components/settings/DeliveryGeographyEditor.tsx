'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import type { DeliveryGeographyAdmin, DeliveryProvince } from '@iranyaragh/contracts';
import { ApiClientError } from '@/lib/api/client';
import { publishDeliveryGeography, readAdminDeliveryGeography } from '@/lib/settings/delivery-geography-api';

export function DeliveryGeographyEditor() {
  const [current, setCurrent] = useState<DeliveryGeographyAdmin | null>(null);
  const [reload, setReload] = useState(0);
  const [source, setSource] = useState('');
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<DeliveryProvince[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<number | null>(null);
  const command = useRef<{ payload: string; key: string } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void readAdminDeliveryGeography(abort.signal).then(result => {
      if (!abort.signal.aborted) { setCurrent(result); setSource(result.sourceUrl ?? ''); }
    }).catch(() => { if (!abort.signal.aborted) setError('دریافت مرجع مقصد انجام نشد.'); });
    return () => abort.abort();
  }, [reload]);

  function validateDraft() {
    setError('');
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.length || parsed.some(province => !province || !Array.isArray(province.cities))) {
        setError('فایل باید آرایه‌ای از استان‌ها همراه با فهرست شهرهای هر استان باشد.');
        return;
      }
      setPreview(parsed as DeliveryProvince[]);
    } catch {
      setError('قالب JSON معتبر نیست.');
    }
  }

  async function publish() {
    if (!current || !preview || busy) return;
    const body = { expectedVersion: current.version, sourceUrl: source.trim(), provinces: preview };
    const payload = JSON.stringify(body);
    if (command.current?.payload !== payload) command.current = { payload, key: `delivery-geography-${crypto.randomUUID()}` };
    setBusy(true);
    setError('');
    try {
      const result = await publishDeliveryGeography(body, command.current.key);
      setCurrent(result);
      setPublished(result.version);
      setPreview(null);
      setRaw('');
      command.current = null;
    } catch (failure) {
      if (failure instanceof ApiClientError && failure.code === 'STALE_VERSION') {
        setError('مرجع مقصد تغییر کرده است. نسخهٔ جدید را دریافت و داده‌ها را دوباره مرور کنید.');
      } else if (failure instanceof ApiClientError && failure.code === 'INVALID_REQUEST') {
        setError('نشانی منبع، شناسه‌ها، کد استان یا فهرست شهرها معتبر نیست.');
      } else if (failure instanceof ApiClientError && failure.code === 'AUTH_REAUTHENTICATION_REQUIRED') {
        setError(failure.message);
      } else {
        setError('انتشار تأیید نشد. برای بررسی نتیجه همین درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setBusy(false);
    }
  }

  return <Paper component="section" variant="outlined" sx={{ mt: 3, p: 3 }}>
    <Stack gap={2}>
      <Typography component="h2" variant="h6">مرجع استان و شهر برای ارسال</Typography>
      {!current ? <Typography role="status">مرجع مقصد در دسترس نیست.</Typography> :
        <Typography>نسخهٔ فعلی {current.version.toLocaleString('fa-IR')}، شامل {current.provinces.length.toLocaleString('fa-IR')} استان</Typography>}
      {error && <Alert severity="error">{error}</Alert>}
      {published !== null && <Alert severity="success">نسخهٔ {published.toLocaleString('fa-IR')} منتشر شد.</Alert>}
      <TextField label="نشانی منبع معتبر HTTPS" type="url" disabled={!current || busy} value={source}
        onChange={event => { setSource(event.target.value); setPreview(null); }} />
      <TextField label="دادهٔ استان‌ها و شهرها (JSON)" multiline minRows={4} disabled={!current || busy} value={raw}
        helperText="هر استان شامل id، code، name و cities است. هر شهر شامل id و name از همان مرجع است."
        onChange={event => { setRaw(event.target.value); setPreview(null); }} />
      {preview && <Alert severity="info">
        {preview.length.toLocaleString('fa-IR')} استان و {preview.reduce((count, province) => count + province.cities.length, 0).toLocaleString('fa-IR')} شهر برای بررسی سرور آماده‌اند. پس از انتشار، قواعد جغرافیایی نسخهٔ قبلی تا بازبینی تخفیفی اعمال نمی‌کنند.
      </Alert>}
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button disabled={busy} onClick={() => { setError(''); setPreview(null); setReload(value => value + 1); }}>دریافت نسخهٔ فعلی</Button>
        <Button disabled={!current || !raw.trim() || !source.trim() || busy} onClick={validateDraft}>مرور ساختار داده</Button>
        <Button variant="contained" disabled={!preview || busy} onClick={() => void publish()}>انتشار نسخهٔ مرجع</Button>
      </Stack>
    </Stack>
  </Paper>;
}
