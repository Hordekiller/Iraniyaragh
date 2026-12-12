'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Stack, Typography } from '@mui/material';
import type { CustomerTradeAccount, CustomerTradeAccountResponse, CustomerTradeReview } from '@iranyaragh/contracts';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { newCustomerCommandKey } from '@/lib/customers/customers-api';

const labels = { PENDING: 'در انتظار بررسی', APPROVED: 'تأیید شده', REJECTED: 'رد شده', REVOKED: 'لغو شده' };
type Command = { input: CustomerTradeReview; key: string };

export function CustomerTradePanel({ id, canReview, onChanged }: Readonly<{ id: string; canReview: boolean; onChanged: () => void }>) {
  const path = `/customers/admin/${encodeURIComponent(id)}/trade`;
  const [trade, setTrade] = useState<CustomerTradeAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Command | null>(null);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    void apiFetch<CustomerTradeAccountResponse['data']>(path, { token: getAccessToken(), signal: abort.signal })
      .then(response => {
        if (abort.signal.aborted) return;
        setTrade(response.data.trade);
        setStale(false);
      }).catch(() => {
        if (!abort.signal.aborted) setError('وضعیت همکاری دریافت نشد.');
      }).finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [path, reload]);

  async function save(command: Command) {
    setPending(command);
    setSaving(true);
    setError('');
    try {
      const response = await apiFetch<CustomerTradeAccountResponse['data']>(path, {
        token: getAccessToken(), method: 'PUT', body: command.input, headers: { 'Idempotency-Key': command.key },
      });
      if (response.data.trade?.status !== command.input.status) throw new Error('Unconfirmed trade account decision');
      setTrade(response.data.trade);
      setPending(null);
      onChanged();
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'VERSION_CONFLICT') {
        setStale(true);
        setPending(null);
        setError('وضعیت همکاری تغییر کرده است. اطلاعات را دوباره دریافت کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.statusCode !== 429 && cause.code !== 'RETRYABLE_CONFLICT') {
        setPending(null);
        setError(cause.code === 'AUTH_REAUTHENTICATION_REQUIRED' ? 'برای تغییر وضعیت همکاری، هویت ادمین را دوباره تأیید کنید.' : 'تغییر وضعیت همکاری پذیرفته نشد.');
      } else {
        setError('نتیجهٔ ثبت مشخص نیست. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      setSaving(false);
    }
  }

  function review(status: CustomerTradeReview['status']) {
    if (trade) void save({ input: { status, expectedVersion: trade.version }, key: newCustomerCommandKey('trade') });
  }

  return <Stack border={1} borderColor="divider" borderRadius={2} p={2} spacing={1}>
    <Typography component="h2" fontWeight={700}>حساب همکاری کابینت‌ساز</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    {loading && <Typography variant="body2" role="status">در حال دریافت درخواست همکاری…</Typography>}
    {!loading && error && !pending && (stale || !trade) && <Button onClick={() => {
      setLoading(true);
      setError('');
      setReload(value => value + 1);
    }}>دریافت دوباره وضعیت</Button>}
    {!loading && !error && !trade && <Typography variant="body2">درخواستی ثبت نشده است.</Typography>}
    {trade && <Typography variant="body2">{trade.businessName} · {labels[trade.status]}</Typography>}
    {canReview && !stale && (pending ? <Button disabled={saving} onClick={() => void save(pending)}>ارسال دوبارهٔ همان تصمیم</Button> :
      <Stack direction="row" spacing={1} flexWrap="wrap">
        {trade?.status === 'PENDING' && <>
          <Button disabled={saving} onClick={() => review('APPROVED')}>تأیید همکاری</Button>
          <Button disabled={saving} color="error" onClick={() => review('REJECTED')}>رد درخواست</Button>
        </>}
        {trade?.status === 'APPROVED' && <Button disabled={saving} color="error" onClick={() => review('REVOKED')}>لغو دسترسی همکاری</Button>}
      </Stack>)}
  </Stack>;
}
