'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, Paper, Stack, TextField, Typography } from '@mui/material';
import type { StorefrontTrustBadgeConfig, StorefrontTrustBadgeInput, StorefrontTrustBadgeUpdate } from '@iranyaragh/contracts';
import { apiFetch } from '@/lib/api/client';
import { getAccessToken } from '@/lib/auth/token-store';
import { randomUuid } from '@/lib/crypto/random-uuid';
import { StorefrontAssetPicker } from './StorefrontAssetPicker';

export function StorefrontTrustBadgesEditor() {
  const [open, setOpen] = useState(false);
  return <Paper variant="outlined" sx={{ p: 2 }}>
    <Stack gap={1}>
      <Typography variant="h6">نشان‌های تأیید دیگر</Typography>
      <Typography color="text.secondary">فقط نشان دارای مجوز انتشار تصویر و نشانی رسمی استعلام را وارد کنید. این بخش جایگزین نماد اعتماد الکترونیکی نیست.</Typography>
      <Button onClick={() => setOpen(value => !value)} aria-expanded={open}>{open ? 'بستن مدیریت نشان‌ها' : 'مدیریت نشان‌ها'}</Button>
      {open && <BadgeEditor />}
    </Stack>
  </Paper>;
}
function BadgeEditor() {
  const [config, setConfig] = useState<StorefrontTrustBadgeConfig | null>(null);
  const [domains, setDomains] = useState('');
  const [badges, setBadges] = useState<StorefrontTrustBadgeInput[]>([]);
  const [domainsAttested, setDomainsAttested] = useState(false);
  const [publicationAttested, setPublicationAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mediaWork, setMediaWork] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<{ success: boolean; text: string } | null>(null);
  const [reload, setReload] = useState(0);
  const approvedDomains = domains.split(/\s+/u).filter(Boolean);
  const hasActive = badges.some(item => item.enabled);
  function accept(value: StorefrontTrustBadgeConfig) {
    setConfig(value); setDomains(value.approvedDomains.join('\n')); setBadges(value.badges);
    setDomainsAttested(false); setPublicationAttested(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ config: StorefrontTrustBadgeConfig }>('/catalog/storefront-trust-badges/admin', { token: getAccessToken(), signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) accept(data.config); })
      .catch(() => { if (!controller.signal.aborted) setMessage({ success: false, text: 'دریافت نشان‌ها انجام نشد.' }); });
    return () => controller.abort();
  }, [reload]);
  function change(id: string, patch: Partial<StorefrontTrustBadgeInput>) {
    setBadges(value => value.map(b => b.id === id ? { ...b, ...patch } : b));
    setPublicationAttested(false);
  }
  const savingDisabled = busy || Object.values(mediaWork).some(Boolean) ||
    (approvedDomains.length > 0 && !domainsAttested) || (hasActive && !publicationAttested) ||
    badges.some(b => !b.label.trim() || !b.issuerDomain.trim() || !b.verificationUrl.trim() || !b.mediaId);
  async function save() {
    if (!config || savingDisabled) return;
    const body: StorefrontTrustBadgeUpdate = {
      expectedVersion: config.version, approvedDomains, badges,
      ...(domainsAttested ? { domainsAttested: true } : {}), ...(publicationAttested ? { publicationAttested: true } : {}),
    };
    setBusy(true); setMessage(null);
    try {
      const { data } = await apiFetch<{ config: StorefrontTrustBadgeConfig }>('/catalog/storefront-trust-badges/admin', { token: getAccessToken(), method: 'PUT', body });
      accept(data.config); setMessage({ success: true, text: 'تنظیمات نشان‌ها منتشر شد.' });
    } catch {
      setMessage({ success: false, text: 'ذخیره انجام نشد؛ دامنه، تصویر آماده، مجوزها، تاریخ و نشست احراز هویت تازه را بررسی کنید؛ سپس بازخوانی کنید.' });
    } finally { setBusy(false); }
  }
  return <Stack gap={2}>
    {message && <Alert severity={message.success ? 'success' : 'error'}>{message.text}</Alert>}
    {!config ? <Button onClick={() => setReload(value => value + 1)}>بازخوانی نشان‌ها</Button> : <>
      <TextField label="دامنه‌های رسمی تأییدشده (هر خط یک دامنه)" multiline minRows={2} value={domains} disabled={busy} inputProps={{ dir: 'ltr', maxLength: 2048 }}
        onChange={event => { setDomains(event.target.value); setDomainsAttested(false); setPublicationAttested(false); }} />
      {!!approvedDomains.length && <FormControlLabel control={<Checkbox checked={domainsAttested} disabled={busy} onChange={event => setDomainsAttested(event.target.checked)} />}
        label="مالک فروشگاه دامنه‌های رسمی صادرکنندگان را شخصاً بررسی و تأیید کرده است." />}
      {!badges.length && <Typography color="text.secondary">هنوز نشانی ثبت نشده است.</Typography>}
      {badges.map((badge, index) => <Paper key={badge.id} component="fieldset" aria-label={`نشان ${index + 1}`} sx={{ p: 2 }}>
        <Stack gap={1}>
          <TextField label="نام نشان (متن جایگزین تصویر)" value={badge.label} inputProps={{ maxLength: 80 }} disabled={busy} onChange={event => change(badge.id, { label: event.target.value })} />
          <TextField label="دامنه رسمی صادرکننده" value={badge.issuerDomain} inputProps={{ dir: 'ltr', maxLength: 253 }} disabled={busy} onChange={event => change(badge.id, { issuerDomain: event.target.value })} />
          <TextField label="نشانی HTTPS استعلام رسمی" value={badge.verificationUrl} inputProps={{ dir: 'ltr', maxLength: 500 }} disabled={busy} onChange={event => change(badge.id, { verificationUrl: event.target.value })} />
          <TextField type="date" label="پایان اعتبار (اختیاری، نیمه‌شب UTC)" slotProps={{ inputLabel: { shrink: true } }} value={badge.expiresAt?.slice(0, 10) ?? ''} disabled={busy}
            onChange={event => change(badge.id, { expiresAt: event.target.value ? new Date(event.target.value + 'T00:00:00Z').toISOString() : null })} />
          <StorefrontAssetPicker label="تصویر مجاز و آماده نشان" value={badge.mediaId || null} alt={badge.label} disabled={busy}
            onChange={value => change(badge.id, { mediaId: value ?? '' })} onWorkChange={value => setMediaWork(current => ({ ...current, [badge.id]: value }))} />
          <FormControlLabel control={<Checkbox checked={badge.enabled} disabled={busy} onChange={event => change(badge.id, { enabled: event.target.checked })} />} label="انتشار نشان" />
          <Button color="error" disabled={busy || mediaWork[badge.id]} onClick={() => { setBadges(value => value.filter(item => item.id !== badge.id)); setPublicationAttested(false); }}>حذف نشان</Button>
        </Stack>
      </Paper>)}
      {hasActive && <FormControlLabel control={<Checkbox checked={publicationAttested} disabled={busy} onChange={event => setPublicationAttested(event.target.checked)} />}
        label="تأیید می‌کنم نشان‌های فعال برای همین فروشگاه معتبرند، استعلام رسمی و مجوز انتشار تصویر محلی را بررسی کرده‌ام." />}
      <Stack direction="row" gap={1}>
        <Button disabled={busy || badges.length >= 8} onClick={() => setBadges(value => [...value, { id: randomUuid(), issuerType: 'EXTERNAL_ISSUER', issuerDomain: '', verificationUrl: '', label: '', mediaId: '', enabled: false, expiresAt: null }])}>افزودن نشان</Button>
        <Button variant="contained" disabled={savingDisabled} onClick={() => void save()}>ذخیره و انتشار نشان‌ها</Button>
        <Button disabled={busy} onClick={() => setReload(value => value + 1)}>بازخوانی</Button>
      </Stack>
    </>}
  </Stack>;
}
