'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import type { InboxCampaignInput, InboxCampaignView } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { canManageSettings } from '@/lib/settings/settings-permissions';

const path = '/notifications/campaigns/admin';
const empty = { title: '', body: '', startsAt: '', endsAt: '' };
const date = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tehran' });
const count = new Intl.NumberFormat('fa-IR');
type Command = { key: string; suffix: string; input: InboxCampaignInput | { expectedVersion: number } };

function status(row: InboxCampaignView, now: number) {
  if (row.cancelledAt) return 'لغو شده';
  if (row.completedAt) return 'ارسال پایان یافته';
  if (Date.parse(row.endsAt) <= now) return 'مهلت پایان یافته';
  return Date.parse(row.startsAt) > now ? 'زمان‌بندی شده' : 'آماده ارسال';
}

export function InboxCampaignsPage() {
  const { user, isRestoring } = useAuth();
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <CampaignEditor key={user?.userId} />;
}

function CampaignEditor() {
  const [rows, setRows] = useState<InboxCampaignView[]>();
  const [draft, setDraft] = useState<InboxCampaignInput>(empty);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<Command | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void apiFetch<InboxCampaignView[]>(path, { token: getAccessToken(), signal: abort.signal }).then(({ data }) => {
      if (!abort.signal.aborted) setRows(data);
    }, () => { if (!abort.signal.aborted) setError('دریافت کمپین‌ها ممکن نشد.'); });
    return () => { abort.abort(); flight.current?.abort(); };
  }, [reload]);

  async function execute(command: Command) {
    if (flight.current) return;
    const abort = new AbortController();
    flight.current = abort;
    setBusy(true);
    setPending(command);
    setError('');
    setSaved('');
    try {
      const { data } = await apiFetch<InboxCampaignView>(path + command.suffix, {
        token: getAccessToken(), signal: abort.signal, method: 'POST', body: command.input, headers: { 'Idempotency-Key': command.key },
      });
      if (abort.signal.aborted) return;
      setRows(current => [data, ...(current ?? []).filter(row => row.id !== data.id)].slice(0, 50));
      setPending(null);
      setConfirm(null);
      setSaved(command.suffix ? 'لغو کمپین در سرور ثبت شد.' : 'زمان‌بندی کمپین در سرور ثبت شد.');
      if (!command.suffix) setDraft(empty);
    } catch (cause) {
      if (abort.signal.aborted) return;
      if (cause instanceof ApiClientError && ['STALE_VERSION', 'CONFLICT'].includes(cause.code)) {
        setPending(null);
        setConfirm(null);
        setRows(undefined);
        setError('وضعیت کمپین تغییر کرده است. دوباره اطلاعات را دریافت کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.statusCode !== 429 && cause.statusCode !== 409) {
        setPending(null);
        setError(cause.code === 'AUTH_REAUTHENTICATION_REQUIRED' ? 'برای این تغییر رمز و کد دومرحله‌ای را دوباره تأیید کنید.' :
          'زمان، متن و دسترسی ارسال کمپین را بررسی کنید.');
      } else {
        setError('نتیجهٔ درخواست تأیید نشد. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      flight.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  const start = Date.parse(draft.startsAt);
  const end = Date.parse(draft.endsAt);
  const ready = Boolean(draft.title.trim() && draft.body.trim() && Number.isFinite(start) && end > start);
  const locked = busy || Boolean(pending) || !rows;
  const now = Date.now();
  const fields = [['title', 'عنوان', 160], ['body', 'متن اعلان', 400], ['startsAt', 'شروع به وقت دستگاه', undefined], ['endsAt', 'پایان به وقت دستگاه', undefined]] as const;

  return <Stack spacing={2}>
    <PageHeader title="کمپین‌های صندوق اعلان" description="ارسال داخل سایت در بازهٔ انتخابی و فقط برای مشتریانی انجام می‌شود که پیش از شروع رضایت داده‌اند." />
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">{saved}</Alert>}
    {pending ? <Button disabled={busy} onClick={() => void execute(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
      <Button disabled={busy} onClick={() => { setError(''); setReload(value => value + 1); }}>دریافت دوبارهٔ کمپین‌ها</Button>}
    {!rows && !error && <Typography role="status">در حال دریافت کمپین‌ها…</Typography>}
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={2} component="form" onSubmit={event => {
        event.preventDefault();
        if (!ready || locked) return;
        if (start <= Date.now()) { setError('زمان شروع باید در آینده باشد.'); return; }
        void execute({ key: `inbox-campaign-${randomUuid()}`, suffix: '', input: {
          title: draft.title.trim(), body: draft.body.trim(), startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
        } });
      }}>
        {fields.map(([field, label, maxLength]) => <TextField key={field} label={label} required disabled={locked}
          multiline={field === 'body'} minRows={field === 'body' ? 3 : undefined}
          type={maxLength === undefined ? 'datetime-local' : 'text'} value={draft[field]}
          slotProps={{ inputLabel: maxLength === undefined ? { shrink: true } : {}, htmlInput: { maxLength } }}
          onChange={event => setDraft({ ...draft, [field]: event.target.value })} />)}
        <Button variant="contained" type="submit" disabled={!ready || locked}>زمان‌بندی کمپین</Button>
      </Stack>
    </Paper>
    {rows?.length === 0 && <Typography>کمپینی زمان‌بندی نشده است.</Typography>}
    {rows?.map(row => <Paper key={row.id} variant="outlined" sx={{ p: 2 }}>
      <Typography component="h2" fontWeight={700}>{row.title}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.body}</Typography>
      <Typography variant="body2">{date.format(new Date(row.startsAt))} تا {date.format(new Date(row.endsAt))} به وقت تهران</Typography>
      <Typography variant="body2">{status(row, now)} · {count.format(row.delivered)} اعلان ثبت شده</Typography>
      {!row.cancelledAt && !row.completedAt && Date.parse(row.endsAt) > now && (confirm === row.id ?
        <Stack spacing={1} direction="row">
          <Button color="error" disabled={locked} onClick={() => void execute({ key: `inbox-cancel-${randomUuid()}`,
            suffix: `/${encodeURIComponent(row.id)}/cancel`, input: { expectedVersion: row.version } })}>تأیید لغو</Button>
          <Button disabled={locked} onClick={() => setConfirm(null)}>انصراف</Button>
        </Stack> : <Button color="error" disabled={locked} onClick={() => setConfirm(row.id)}>لغو ارسال‌های بعدی</Button>)}
    </Paper>)}
  </Stack>;
}
