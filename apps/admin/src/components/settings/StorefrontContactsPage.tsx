'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { DEFAULT_STOREFRONT_TRUST_SEAL, isStorefrontTrustSeal } from '@iranyaragh/contracts/storefront-trust-seal.cjs';
import { defaultStorefrontIdentity, normalizeStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';
import type { StorefrontTrustSeal, ContactChannel, StorefrontContactLink, StorefrontContactsAdmin, StorefrontPublicIdentity } from '@iranyaragh/contracts';
import { StorefrontTrustBadgesEditor } from './StorefrontTrustBadgesEditor';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { readStorefrontContacts, saveStorefrontContacts, saveStorefrontIdentity } from '@/lib/settings/storefront-contacts-api';
import { ApiAbortError, ApiClientError } from '@/lib/api/client';
import { randomUuid } from '@/lib/crypto/random-uuid';

const CHANNELS: { value: ContactChannel; label: string }[] = [
  { value: 'instagram', label: 'اینستاگرام' }, { value: 'whatsapp', label: 'واتس‌اپ' },
  { value: 'bale', label: 'بله' }, { value: 'phone', label: 'شماره تماس' }, { value: 'other', label: 'پیوند دیگر' },
];
const defaultLabel = (channel: ContactChannel) => CHANNELS.find(item => item.value === channel)?.label ?? '';

export function StorefrontContactsPage() {
  const { user, isRestoring } = useAuth();
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <ContactsEditor key={user?.userId} />;
}

function ContactsEditor() {
  const [config, setConfig] = useState<StorefrontContactsAdmin | null>(null);
  const [identity, setIdentity] = useState<StorefrontPublicIdentity>(defaultStorefrontIdentity);
  const [resetIdentity, setResetIdentity] = useState(false);
  const [identityUncertain, setIdentityUncertain] = useState(false);
  const [links, setLinks] = useState<StorefrontContactLink[]>([]);
  const [seal, setSeal] = useState<StorefrontTrustSeal | null>(null);
  const [sealVerified, setSealVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    readStorefrontContacts(controller.signal)
      .then(value => { if (controller.signal.aborted) return; setConfig(value); setIdentity(value.identity ?? defaultStorefrontIdentity()); setResetIdentity(false); setIdentityUncertain(false); setLinks(value.links); setSeal(value.trustSeal === undefined ? DEFAULT_STOREFRONT_TRUST_SEAL : value.trustSeal); setSealVerified(false); })
      .catch(error => { if (!(error instanceof ApiAbortError)) setMessage({ severity: 'error', text: 'دریافت تنظیمات ارتباطی انجام نشد. دوباره تلاش کنید.' }); });
    return () => controller.abort();
  }, [reload]);

  const change = (id: string, patch: Partial<StorefrontContactLink>) => {
    setLinks(current => current.map(item => item.id === id ? { ...item, ...patch } : item)); setMessage(null);
  };
  const add = () => { setLinks(current => [...current, { id: randomUuid(), channel: 'instagram', label: 'اینستاگرام', value: '' }]); setMessage(null); };
  const remove = (id: string) => { setLinks(current => current.filter(item => item.id !== id)); setMessage(null); };
  async function save() {
    if (!config || busy || (sealDirty && seal !== null && (!sealVerified || !isStorefrontTrustSeal(seal)))) return;
    setBusy(true); setMessage(null);
    try {
      const saved = await saveStorefrontContacts({ expectedVersion: config.version, links, ...(sealDirty ? { trustSeal: seal, ...(seal !== null ? { trustSealVerified: true as const } : {}) } : {}) });
      setConfig(saved); setLinks(saved.links); setSeal(saved.trustSeal === undefined ? DEFAULT_STOREFRONT_TRUST_SEAL : saved.trustSeal); setSealVerified(false); setMessage({ severity: 'success', text: 'راه‌های ارتباطی ذخیره و منتشر شدند.' });
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'STALE_VERSION') {
        setMessage({ severity: 'error', text: 'این تنظیمات هم‌زمان تغییر کرده‌اند؛ نسخهٔ جدید دریافت شد. دوباره بررسی کنید.' }); setReload(value => value + 1);
      } else setMessage({ severity: 'error', text: error instanceof ApiClientError && error.code === 'INVALID_CONTACTS' ? 'عنوان یا نشانی یکی از راه‌های ارتباطی معتبر نیست. برای پیوندها از https و برای تماس از شماره استفاده کنید.' : 'نتیجهٔ ذخیره مشخص نیست؛ پیش از تلاش دوباره صفحه را بازخوانی کنید.' });
    } finally { setBusy(false); }
  }

  const sealDirty = config !== null && JSON.stringify(seal) !== JSON.stringify(config.trustSeal === undefined ? DEFAULT_STOREFRONT_TRUST_SEAL : config.trustSeal);
  const dirty = config !== null && (JSON.stringify(links) !== JSON.stringify(config.links) || sealDirty);
  const sealValid = !sealDirty || seal === null || (sealVerified && isStorefrontTrustSeal(seal));
  const publishedIdentity = config?.identity ?? defaultStorefrontIdentity();
  const identityDirty = resetIdentity || JSON.stringify(identity) !== JSON.stringify(publishedIdentity);
  const validIdentity = normalizeStorefrontIdentity(identity);
  async function publishIdentity() {
    if (!config || busy || dirty || !identityDirty || !validIdentity || identityUncertain) return;
    setBusy(true); setMessage(null);
    try {
      const result = await saveStorefrontIdentity({ expectedVersion: config.version, identity: resetIdentity ? null : validIdentity });
      const expected = resetIdentity ? defaultStorefrontIdentity() : validIdentity;
      const confirmed = normalizeStorefrontIdentity(result.identity);
      if (result.version !== config.version + 1 || !confirmed || JSON.stringify(confirmed) !== JSON.stringify(expected)) throw new Error('Unconfirmed identity publication');
      setConfig({ ...config, ...result }); setIdentity(confirmed); setResetIdentity(false);
      setMessage({ severity: 'success', text: 'متن معرفی منتشر شد؛ تغییرات پس از بازخوانی کش نمایش داده می‌شوند.' });
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'STALE_VERSION') {
        setIdentityUncertain(true);
        setMessage({ severity: 'error', text: 'تنظیمات هم‌زمان تغییر کرده‌اند؛ دوباره بررسی کنید.' }); setReload(value => value + 1);
      } else if (error instanceof ApiClientError && error.code === 'AUTH_REAUTHENTICATION_REQUIRED') {
        setMessage({ severity: 'error', text: 'برای انتشار متن، احراز هویت دومرحله‌ای تازه لازم است.' });
      } else {
        setIdentityUncertain(true);
        setMessage({ severity: 'error', text: 'متن منتشر نشد یا نتیجهٔ ذخیره مشخص نیست؛ پیش از تلاش دوباره بازخوانی کنید.' });
      }
    } finally { setBusy(false); }
  }
  return <Stack gap={3}>
    <PageHeader title="راه‌های ارتباطی شناور" description="پیوندهای دکمهٔ ارتباط بالای راهنمای صفحه را مدیریت کنید. هر مورد را می‌توانید اضافه، ویرایش یا حذف کنید." breadcrumbs={[{ label: 'تنظیمات', href: '/settings' }, { label: 'راه‌های ارتباطی' }]} />
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack gap={2}>
        {!config && <Typography role="status">در حال دریافت تنظیمات…</Typography>}
        {config && <>
          <Alert severity="info">فقط موارد ذخیره‌شده نمایش داده می‌شوند. برای اینستاگرام، واتس‌اپ، بله و پیوندهای دیگر، نشانی کامل https وارد کنید؛ برای تماس، شماره را بنویسید. حداکثر ۱۲ مورد.</Alert>
          {links.length === 0 && <Typography color="text.secondary">هنوز راه ارتباطی ثبت نشده است؛ دکمهٔ ارتباط در فروشگاه دیده نمی‌شود.</Typography>}
          {links.map((link, index) => <Paper key={link.id} variant="outlined" sx={{ p: 2 }} component="fieldset" aria-label={`راه ارتباطی ${index + 1}`}>
            <Stack gap={1.5}>
              <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5}>
                <TextField select label="نوع" size="small" value={link.channel} disabled={busy} sx={{ minWidth: 160 }} onChange={event => { const channel = event.target.value as ContactChannel; change(link.id, { channel, label: defaultLabel(channel), value: '' }); }}>
                  {CHANNELS.map(option => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
                </TextField>
                <TextField label="عنوان نمایشی" size="small" fullWidth value={link.label} disabled={busy} inputProps={{ maxLength: 40 }} onChange={event => change(link.id, { label: event.target.value })} />
                <TextField label={link.channel === 'phone' ? 'شماره تماس' : 'نشانی کامل https'} size="small" fullWidth value={link.value} disabled={busy} inputProps={{ dir: 'ltr', maxLength: 500 }} placeholder={link.channel === 'phone' ? '+9821…' : 'نشانی کامل پیوند'} onChange={event => change(link.id, { value: event.target.value })} />
              </Stack>
              <Stack direction="row" gap={1}><Button color="error" type="button" disabled={busy} onClick={() => remove(link.id)}>حذف</Button></Stack>
            </Stack>
          </Paper>)}
          <Paper variant="outlined" sx={{ p: 2 }} component="fieldset" aria-label="نماد اعتماد">
            <Stack gap={1}>
              <Typography variant="h6">نماد اعتماد الکترونیکی</Typography>
              <FormControlLabel control={<Checkbox checked={seal !== null} disabled={busy} onChange={event => { setSeal(event.target.checked ? { ...DEFAULT_STOREFRONT_TRUST_SEAL } : null); setSealVerified(false); }} />} label="نمایش نماد در پایین فروشگاه" />
              {seal && <>
                <TextField label="شناسه نماد" value={seal.id} disabled={busy} inputProps={{ maxLength: 12, dir: 'ltr' }} onChange={event => { setSeal({ ...seal, id: event.target.value }); setSealVerified(false); }} />
                <TextField label="کد عمومی نماد" value={seal.code} disabled={busy} inputProps={{ maxLength: 128, dir: 'ltr' }} onChange={event => { setSeal({ ...seal, code: event.target.value }); setSealVerified(false); }} />
                {sealDirty && <FormControlLabel control={<Checkbox checked={sealVerified} onChange={event => setSealVerified(event.target.checked)} disabled={busy} />} label="تأیید می‌کنم شناسه و کد از نماد رسمی همین فروشگاه گرفته شده‌اند" />}
              </>}
            </Stack>
          </Paper>
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Button variant="outlined" disabled={busy || links.length >= 12} onClick={add}>افزودن راه ارتباطی</Button>
            <Button variant="contained" disabled={busy || !dirty || !sealValid} onClick={() => void save()}>{busy ? 'در حال ذخیره…' : 'ذخیره و انتشار'}</Button>
          </Stack>
          <Paper variant="outlined" sx={{ p: 2 }} component="fieldset" aria-label="معرفی عمومی فروشگاه">
            <Stack gap={2}>
              <Typography variant="h6">معرفی عمومی فروشگاه</Typography>
              <Typography color="text.secondary">عبارت کوتاه در سربرگ و پابرگ نمایش داده می‌شود. توضیح معرفی در دادهٔ ساختاریافتهٔ فروشگاه نیز منتشر می‌شود. متن عمومی است؛ اطلاعات خصوصی یا ادعاهای تأییدنشده وارد نکنید.</Typography>
              <TextField label="عبارت کوتاه فروشگاه" value={identity.footerTagline} fullWidth disabled={busy || Boolean(dirty)} inputProps={{ maxLength: 100 }} onChange={event => { setIdentity({ ...identity, footerTagline: event.target.value }); setResetIdentity(false); setMessage(null); }} />
              <TextField label="توضیح معرفی فروشگاه" helperText="متن ساده در یک پاراگراف بدون شکست خط؛ حداکثر ۲۴۰ نویسه" value={identity.organizationDescription} multiline fullWidth disabled={busy || Boolean(dirty)} inputProps={{ maxLength: 240 }} onChange={event => { setIdentity({ ...identity, organizationDescription: event.target.value }); setResetIdentity(false); setMessage(null); }} />
              {!validIdentity && <Alert severity="error">متن باید ساده، بدون کد یا علامت‌های کنترلی و در محدودهٔ طول مجاز باشد.</Alert>}
              {dirty && <Typography color="text.secondary">ابتدا تغییر راه‌های ارتباطی را ذخیره کنید.</Typography>}
              <Stack direction="row" gap={1} flexWrap="wrap">
                <Button variant="outlined" disabled={busy || Boolean(dirty)} onClick={() => { setIdentity(defaultStorefrontIdentity()); setResetIdentity(true); }}>بازگرداندن متن اولیه</Button>
                <Button disabled={busy || !identityDirty} onClick={() => { setIdentity(publishedIdentity); setResetIdentity(false); }}>لغو تغییر متن</Button>
                <Button variant="contained" disabled={busy || Boolean(dirty) || !identityDirty || !validIdentity || identityUncertain} onClick={() => void publishIdentity()}>انتشار متن معرفی</Button>
                {identityUncertain && <Button disabled={busy || Boolean(dirty)} onClick={() => setReload(value => value + 1)}>بازخوانی متن منتشرشده</Button>}
              </Stack>
            </Stack>
          </Paper>
          <Typography variant="caption" color="text.secondary">نسخهٔ {config.version} · آخرین تغییر: {config.updatedAt ? new Date(config.updatedAt).toLocaleString('fa-IR') : 'هنوز ذخیره نشده'}</Typography>
        </>}
        {message && <Alert severity={message.severity}>{message.text}</Alert>}
        {!config && message?.severity === 'error' && <Button onClick={() => setReload(value => value + 1)}>تلاش دوباره</Button>}
      </Stack>
    </Paper>
    <StorefrontTrustBadgesEditor />
  </Stack>;
}
