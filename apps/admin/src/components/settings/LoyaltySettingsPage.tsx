'use client';

import { RedemptionSettingsPanel } from './RedemptionSettingsPanel';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import type { LoyaltyBlocker, LoyaltyPolicyView, UpdateLoyaltyPolicy } from '@iranyaragh/contracts';
import { PageHeader } from '@/components/ui/PageHeader';
import { ApiClientError, apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { canManageSettings } from '@/lib/settings/settings-permissions';

const reasons: Record<LoyaltyBlocker, string> = {
  REDEMPTION_DISABLED: 'خرج امتیاز غیرفعال است.',
  REDEMPTION_TERMS_REQUIRED: 'درگاه پرداخت برای تبدیل امتیاز آماده نیست.',
  CHECKOUT_ALLOCATION_REQUIRED: 'تخصیص تخفیف به ردیف‌های خرید و صورتحساب لازم است.',
  REFUND_POLICY_REQUIRED: 'قاعده بازگرداندن امتیاز پس از بازپرداخت نیازمند بررسی دستی است.',
  EXPIRY_LOTS_REQUIRED: 'انقضا به سابقه مصرف هر نوبت کسب امتیاز و سیاست تأییدشده نیاز دارد.',
  TIERS_DISABLED: 'نمایش سطح امتیاز غیرفعال است.',
  TIER_TERMS_REQUIRED: 'مرزها و نام‌های سطح امتیاز تأیید نشده‌اند.',
};
const path = '/settings/admin/loyalty';
type Draft = { unit: string; bonus: string; floor: string };
type Command = { key: string; body: UpdateLoyaltyPolicy };
const defaults = { unit: '', bonus: '', floor: '' };
const toDraft = (policy: LoyaltyPolicyView): Draft => ({
  unit: policy.purchaseUnitIrr ?? '', bonus: policy.referralBonus?.toString() ?? '', floor: policy.referralFloorIrr ?? '',
});
const normalize = (value: string) => value.trim().replace(/[۰-۹]/gu, d => String(d.charCodeAt(0) - 1776)).replace(/[٠-٩]/gu, d => String(d.charCodeAt(0) - 1632));
const positive = (value: string, max: bigint) => /^[1-9][0-9]{0,18}$/u.test(value) && BigInt(value) <= max;

export function LoyaltySettingsPage() {
  const auth = useAuth();
  if (auth.isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(auth.user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <LoyaltyPolicyForm key={auth.user?.userId} />;
}

function LoyaltyPolicyForm() {
  const [blockers, setBlockers] = useState<LoyaltyBlocker[]>([]);
  const [policy, setPolicy] = useState<LoyaltyPolicyView | null>(null);
  const [draft, setDraft] = useState<Draft>(defaults);
  const [reload, requestReload] = useState(0);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Command | null>(null);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void apiFetch<{ policy: LoyaltyPolicyView; blockers?: LoyaltyBlocker[] }>(path, { token: getAccessToken(), signal: abort.signal }).then(({ data }) => {
      if (abort.signal.aborted) return;
      setBlockers(data.blockers ?? []);
      setPolicy(data.policy);
      setDraft(toDraft(data.policy));
    }).catch(() => { if (!abort.signal.aborted) setError('دریافت قواعد باشگاه ممکن نشد.'); });
    return () => { abort.abort(); operation.current?.abort(); };
  }, [reload]);

  async function submit(command: Command) {
    if (operation.current) return;
    const abort = new AbortController();
    operation.current = abort;
    setPending(command);
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      const { data } = await apiFetch<{ policy: LoyaltyPolicyView }>(path, {
        token: getAccessToken(), signal: abort.signal, method: 'PUT', headers: { 'Idempotency-Key': command.key }, body: command.body,
      });
      if (abort.signal.aborted) return;
      setPolicy(data.policy);
      setDraft(toDraft(data.policy));
      setPending(null);
      setSaved(true);
    } catch (cause) {
      if (abort.signal.aborted) return;
      if (cause instanceof ApiClientError && cause.code === 'STALE_VERSION') {
        setPolicy(null);
        setPending(null);
        setError('نسخهٔ قواعد تغییر کرده است. قواعد فعلی را دریافت و بررسی کنید.');
      } else if (cause instanceof ApiClientError && cause.code === 'AUTH_REAUTHENTICATION_REQUIRED') {
        setPending(null);
        setError('برای ثبت قواعد، رمز و کد دومرحله‌ای را دوباره تأیید کنید.');
      } else if (cause instanceof ApiClientError && cause.statusCode < 500 && cause.statusCode !== 429 && cause.statusCode !== 409) {
        setPending(null);
        setError('درخواست پذیرفته نشد. دسترسی و مقادیر واردشده را بررسی کنید.');
      } else {
        setError('نتیجهٔ ثبت تأیید نشد. همان درخواست را دوباره ارسال کنید.');
      }
    } finally {
      operation.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  const unit = normalize(draft.unit);
  const bonus = normalize(draft.bonus);
  const floor = normalize(draft.floor);
  const maxIrr = 9_223_372_036_854_775_807n;
  const valid = (!unit || positive(unit, maxIrr)) && ((!bonus && !floor) || (positive(bonus, 2_147_483_647n) && positive(floor, maxIrr)));
  const fields = [
    ['unit', 'مبلغ خرید به ریال برای هر امتیاز'],
    ['bonus', 'امتیاز معرفی دوست'],
    ['floor', 'حداقل مبلغ خرید دوست به ریال'],
  ] as const;

  return <Stack spacing={2}>
    <PageHeader title="باشگاه مشتریان" description="مبنای امتیاز، مبلغ پرداخت تأییدشده پس از کسر بازپرداخت است. بخش‌های خالی غیرفعال‌اند." />
    {error && <Alert severity="error">{error}</Alert>}
    {saved && <Alert severity="success">نسخهٔ جدید قواعد باشگاه ثبت شد.</Alert>}
    {!policy && (error ? <Button onClick={() => { setError(''); requestReload(n => n + 1); }}>دریافت دوبارهٔ قواعد</Button> :
      <Typography role="status">در حال دریافت قواعد…</Typography>)}
    {blockers.length > 0 && <Alert severity="info"><ul>{blockers.map(code =>
      <li key={code}>{Object.hasOwn(reasons, code) ? reasons[code] : 'شرایط سرور بررسی شود.'}</li>)}</ul></Alert>}
    {policy && <RedemptionSettingsPanel />}
    {policy && <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={2} component="form" onSubmit={event => {
        event.preventDefault();
        if (pending || !valid) return;
        void submit({ key: `loyalty-policy-${randomUuid()}`, body: { expectedVersion: policy.version,
          purchaseUnitIrr: unit || null, referralBonus: bonus ? Number(bonus) : null, referralFloorIrr: floor || null } });
      }}>
        {fields.map(([name, label]) => <TextField key={name} label={label} value={draft[name]} disabled={busy || Boolean(pending)}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }} onChange={event => { setDraft({ ...draft, [name]: event.target.value }); setSaved(false); }} />)}
        {!valid && <Alert severity="warning">مقدارها باید عدد صحیح مثبت باشند. برای معرفی، هر دو مقدار را وارد کنید.</Alert>}
        {pending ? <Button disabled={busy} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</Button> :
          <Button type="submit" variant="contained" disabled={busy || !valid}>ثبت نسخهٔ قواعد</Button>}
      </Stack>
    </Paper>}
  </Stack>;
}
