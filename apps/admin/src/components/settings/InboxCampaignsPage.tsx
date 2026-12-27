'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import type { InboxCampaignInput, InboxCampaignView, NewsletterAdminStatus } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { NewsletterAdminPanel } from './NewsletterAdminPanel';

const path = '/notifications/campaigns/admin';
const newsletterPath = '/notifications/newsletter/admin';
// 200 UTF-16 units minus exact site footer/token and 12-unit carrier reserve.
const SMS_BODY_LIMIT = 78;
type Channel = NonNullable<InboxCampaignInput['channel']>;
type Segment = NonNullable<InboxCampaignInput['segment']>;
type CampaignInput = InboxCampaignInput;
type CampaignView = InboxCampaignView;
const segments: Record<Segment, string> = { ALL: 'همهٔ اعضای واجد شرایط', WITH_PREVIOUS_PAID_ORDER: 'دارای سفارش پرداخت‌شده', WITHOUT_PREVIOUS_PAID_ORDER: 'بدون سفارش پرداخت‌شده' };
function positiveInteger(value: string, max: number) {
  const normalized = value.trim().replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  const parsed = Number(normalized);
  return /^[1-9]\d*$/.test(normalized) && Number.isSafeInteger(parsed) && parsed <= max ? parsed : null;
}
const empty = { title: '', body: '', startsAt: '', endsAt: '' };
const date = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tehran' });
const count = new Intl.NumberFormat('fa-IR');
type Command = { key: string; suffix: string; input: CampaignInput | { expectedVersion: number } };

function status(row: CampaignView, now: number) {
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
  const [rows, setRows] = useState<CampaignView[]>();
  const [draft, setDraft] = useState<InboxCampaignInput>(empty);
  const [channel, setChannel] = useState<Channel>('IN_APP');
  const [segment, setSegment] = useState<Segment>('ALL');
  const [recipientLimit, setRecipientLimit] = useState('');
  const [budget, setBudget] = useState('');
  const [preview, setPreview] = useState<CampaignInput | null>(null);
  const [newsletter, setNewsletter] = useState<NewsletterAdminStatus>();
  const [newsletterError, setNewsletterError] = useState(false);
  const [newsletterReload, setNewsletterReload] = useState(0);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<Command | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const flight = useRef<AbortController | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void apiFetch<CampaignView[]>(path, { token: getAccessToken(), signal: abort.signal }).then(({ data }) => {
      if (!abort.signal.aborted) setRows(data);
    }, () => { if (!abort.signal.aborted) setError('دریافت کمپین‌ها ممکن نشد.'); });
    return () => { abort.abort(); flight.current?.abort(); };
  }, [reload]);

  useEffect(() => {
    const abort = new AbortController();
    setNewsletter(undefined);
    setNewsletterError(false);
    setPreview(null);
    void apiFetch<NewsletterAdminStatus>(newsletterPath, { token: getAccessToken(), signal: abort.signal }).then(({ data }) => {
      if (abort.signal.aborted) return;
      if (!data || typeof data.consentVersion !== 'string' || !data.channels?.sms || !data.channels?.email ||
        typeof data.channels.sms.available !== 'boolean' || typeof data.channels.email.available !== 'boolean') {
        setNewsletterError(true);
        return;
      }
      setNewsletter(data);
    }, () => { if (!abort.signal.aborted) setNewsletterError(true); });
    return () => abort.abort();
  }, [newsletterReload]);

  async function execute(command: Command) {
    if (flight.current) return;
    const abort = new AbortController();
    flight.current = abort;
    setBusy(true);
    setPending(command);
    setError('');
    setSaved('');
    try {
      const { data } = await apiFetch<CampaignView>(path + command.suffix, {
        token: getAccessToken(), signal: abort.signal, method: 'POST', body: command.input, headers: { 'Idempotency-Key': command.key },
      });
      if (abort.signal.aborted) return;
      setRows(current => [data, ...(current ?? []).filter(row => row.id !== data.id)].slice(0, 50));
      setPending(null);
      setConfirm(null);
      setSaved(command.suffix ? 'لغو کمپین در سرور ثبت شد.' : 'زمان‌بندی کمپین در سرور ثبت شد.');
      if (!command.suffix) {
        setDraft(empty);
        setChannel('IN_APP');
        setSegment('ALL');
        setRecipientLimit('');
        setBudget('');
        setPreview(null);
      }
    } catch (cause) {
      if (abort.signal.aborted) return;
      setPreview(null);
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
  const sms = newsletter?.channels.sms;
  const positiveCap = (value: number | null | undefined) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  const smsReady = sms?.available === true && [sms.maxRecipients, sms.maxCostPerSendIrr, sms.dailyMaxSends, sms.minIntervalHours].every(positiveCap);
  const recipients = positiveInteger(recipientLimit, Math.min(1000, sms?.maxRecipients ?? 0));
  const budgetIrr = positiveInteger(budget, 1_000_000_000);
  const minimumBudget = recipients === null || !smsReady ? null : recipients * (sms?.maxCostPerSendIrr ?? 0);
  const budgetValid = budgetIrr !== null && minimumBudget !== null && budgetIrr >= minimumBudget;
  const ready = Boolean(draft.title.trim() && draft.body.trim() && Number.isFinite(start) && end > start &&
    (segment === 'ALL' || !!newsletter) &&
    (channel === 'IN_APP' || (smsReady && recipients !== null && budgetValid && draft.body.trim().length <= SMS_BODY_LIMIT && end - start <= 7 * 86_400_000)));
  const locked = busy || Boolean(pending) || !rows;
  const now = Date.now();
  const fields = [['title', channel === 'SMS' ? 'عنوان داخلی کمپین' : 'عنوان', 160], ['body', 'متن اعلان', channel === 'SMS' ? SMS_BODY_LIMIT : 400], ['startsAt', 'شروع به وقت دستگاه', undefined], ['endsAt', 'پایان به وقت دستگاه', undefined]] as const;

  return <Stack spacing={2}>
    <PageHeader title="خبرنامه و کمپین‌ها" description="ارسال زمان‌بندی‌شده به مشتریان دارای رضایت ثبت‌شده؛ کانال صندوق اعلان یا پیامک، پس از آماده بودن سرویس." />
    <NewsletterAdminPanel status={newsletter} error={newsletterError} refresh={() => setNewsletterReload(value => value + 1)} />
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">{saved}</Alert>}
    {pending ? <Button disabled={busy} onClick={() => void execute(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
      <Button disabled={busy} onClick={() => { setError(''); setReload(value => value + 1); }}>دریافت دوبارهٔ کمپین‌ها</Button>}
    {!rows && !error && <Typography role="status">در حال دریافت کمپین‌ها…</Typography>}
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={2} component="form" onSubmit={event => {
        event.preventDefault();
        if (!ready || locked || preview) return;
        if (start <= Date.now()) { setError('زمان شروع باید در آینده باشد.'); return; }
        const input: CampaignInput = {
          title: draft.title.trim(), body: draft.body.trim(), startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
          ...(newsletter && segment !== 'ALL' ? { segment } : {}),
          ...(channel === 'SMS' && smsReady && recipients !== null && budgetIrr !== null ? { channel, maxRecipients: recipients, budgetIrr } : {}),
        };
        if (channel === 'SMS') setPreview(input);
        else void execute({ key: `inbox-campaign-${randomUuid()}`, suffix: '', input });

      }}>
        <TextField select label="کانال ارسال" value={channel} disabled={locked || !!preview} onChange={event => setChannel(event.target.value as Channel)}>
          <MenuItem value="IN_APP">صندوق اعلان سایت</MenuItem>
          <MenuItem value="SMS" disabled={!smsReady}>پیامک (SMS.ir)</MenuItem>
        </TextField>
        {(newsletter || segment !== 'ALL') && <TextField select label="گروه مخاطبان" value={segment} disabled={locked || !!preview} onChange={event => setSegment(event.target.value as Segment)}>
          {Object.entries(segments).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
        </TextField>}
        {channel === 'SMS' && <>
          {!smsReady && <Alert severity="warning">ارسال پیامکی هنوز مجاز و پیکربندی‌شده نیست.</Alert>}
          <TextField label="حداکثر تعداد مخاطبان" value={recipientLimit} disabled={locked || !!preview}
            error={recipientLimit !== '' && recipients === null} onChange={event => setRecipientLimit(event.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric', dir: 'ltr' } }} />
          <TextField label="سقف بودجهٔ کمپین (ریال)" value={budget} disabled={locked || !!preview}
            error={budget !== '' && !budgetValid} helperText={minimumBudget === null ? 'ابتدا سقف تعداد مخاطبان را مشخص کنید.' : `حداقل بودجهٔ این سقف مخاطب: ${count.format(minimumBudget)} ریال`} onChange={event => setBudget(event.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric', dir: 'ltr' } }} />
          <Typography variant="caption">متن پیام حداکثر ۹۰ نویسه و بازهٔ ارسال حداکثر ۷ روز است؛ نشانی لغو عضویت به‌صورت خودکار از سرور اضافه می‌شود. این سقف بودجه است، نه هزینهٔ قطعی. محدودیت تعداد، بودجه، رضایت و دفعات ارسال سمت سرور کنترل می‌شوند.</Typography>
        </>}
        {fields.map(([field, label, maxLength]) => <TextField key={field} label={label} required disabled={locked || !!preview}
          multiline={field === 'body'} minRows={field === 'body' ? 3 : undefined}
          type={maxLength === undefined ? 'datetime-local' : 'text'} value={draft[field]}
          error={field === 'body' && channel === 'SMS' && draft.body.trim().length > SMS_BODY_LIMIT}
          slotProps={{ inputLabel: maxLength === undefined ? { shrink: true } : {}, htmlInput: { maxLength } }}
          onChange={event => setDraft({ ...draft, [field]: event.target.value })} />)}
        <Button variant="contained" type="submit" disabled={!ready || locked || !!preview}>{channel === 'SMS' ? 'مرور و تأیید زمان‌بندی پیامک' : 'زمان‌بندی کمپین'}</Button>
        {preview && <Alert severity="warning">
          <Stack spacing={1}>
            <Typography fontWeight={700}>بازبینی پیش از زمان‌بندی پیامکی</Typography>
            <Typography variant="body2">{preview.title}</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{preview.body}</Typography>
            <Typography variant="body2">{date.format(new Date(preview.startsAt))} تا {date.format(new Date(preview.endsAt))} به وقت تهران</Typography>
            <Typography variant="body2">{segments[preview.segment ?? 'ALL']} · حداکثر {count.format(preview.maxRecipients ?? 0)} مخاطب · بودجه {count.format(preview.budgetIrr ?? 0)} ریال</Typography>
            <Button color="warning" variant="contained" disabled={locked || !smsReady} onClick={() => {
              if (Date.parse(preview.startsAt) <= Date.now()) { setError('زمان شروع باید در آینده باشد.'); setPreview(null); return; }
              void execute({ key: `sms-campaign-${randomUuid()}`, suffix: '', input: preview });
            }}>تأیید و ثبت زمان‌بندی پیامک</Button>
            <Button disabled={busy} onClick={() => setPreview(null)}>بازگشت و ویرایش</Button>
          </Stack>
        </Alert>}
      </Stack>
    </Paper>
    {rows?.length === 0 && <Typography>کمپینی زمان‌بندی نشده است.</Typography>}
    {rows?.map(row => <Paper key={row.id} variant="outlined" sx={{ p: 2 }}>
      <Typography component="h2" fontWeight={700}>{row.title}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{row.body}</Typography>
      <Typography variant="body2">{date.format(new Date(row.startsAt))} تا {date.format(new Date(row.endsAt))} به وقت تهران</Typography>
      <Typography variant="body2">{status(row, now)} · {row.channel === 'SMS' ? 'پیامک' : 'صندوق اعلان'} · {segments[row.segment ?? 'ALL']}</Typography>
      {row.channel === 'SMS' ? <Typography variant="body2">
        ارجاع به ارائه‌دهنده: {count.format(row.submitted ?? 0)} · ناموفق: {count.format(row.failed ?? 0)} · نامشخص: {count.format(row.unknown ?? 0)} · ارسال‌نشده طبق قواعد: {count.format(row.suppressed ?? 0)} (تحویل قطعی نیست)
        {row.reportEnabled !== undefined && <>
          <br />گزارش تحویل: {row.reportEnabled ? 'فعال' : 'غیرفعال'} · رسیده به گوشی: {count.format(row.handsetDelivered ?? 0)} · نرسیده: {count.format(row.handsetNotDelivered ?? 0)} · در انتظار: {count.format(row.carrierPending ?? 0)} · نامشخص: {count.format(row.reportUnknown ?? 0)}
          <br />{row.providerCostTotal == null ? 'هزینه گزارش‌شده: نامشخص' : `هزینه گزارش‌شده ارائه‌دهنده: ${row.providerCostTotal} (برای ${count.format(row.providerCostCount ?? 0)} پیام؛ واحد و تسویه نهایی تأیید نشده)`}
        </>}
      </Typography> : <Typography variant="body2">{count.format(row.delivered)} اعلان ثبت شده</Typography>}
      {!row.cancelledAt && !row.completedAt && Date.parse(row.endsAt) > now && (confirm === row.id ?
        <Stack spacing={1} direction="row">
          <Button color="error" disabled={locked} onClick={() => void execute({ key: `inbox-cancel-${randomUuid()}`,
            suffix: `/${encodeURIComponent(row.id)}/cancel`, input: { expectedVersion: row.version } })}>تأیید لغو</Button>
          <Button disabled={locked} onClick={() => setConfirm(null)}>انصراف</Button>
        </Stack> : <Button color="error" disabled={locked} onClick={() => setConfirm(row.id)}>لغو ارسال‌های بعدی</Button>)}
    </Paper>)}
  </Stack>;
}
