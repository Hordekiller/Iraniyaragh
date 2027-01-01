'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import type { FooterExternalLink, FooterAppProvider, FooterGroup, StorefrontFooterAdmin, StorefrontFooterPublic } from '@iranyaragh/contracts';
import { defaultStorefrontFooter, normalizeStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import { PageHeader } from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { readStorefrontFooter, saveStorefrontFooter } from '@/lib/settings/storefront-footer-api';
import { ApiAbortError, ApiClientError } from '@/lib/api/client';

const APP_PROVIDER_LABELS: Record<FooterAppProvider, string> = { myket: 'مایکت', googlePlay: 'گوگل پلی', cafeBazaar: 'کافه بازار' };

export function StorefrontFooterPage() {
  const { user, isRestoring } = useAuth();
  if (isRestoring) return <Typography role="status">در حال بررسی نشست…</Typography>;
  if (!canManageSettings(user)) return <Alert severity="error">مجوز مدیریت تنظیمات لازم است.</Alert>;
  return <FooterEditor key={user?.userId} />;
}
function FooterEditor() {
  const [config, setConfig] = useState<StorefrontFooterAdmin | null>(null);
  const [draft, setDraft] = useState<StorefrontFooterPublic>(defaultStorefrontFooter);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    readStorefrontFooter(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setConfig(value); setDraft({ groups: value.groups, quickLinks: value.quickLinks, directions: value.directions, androidApps: value.androidApps, iosInstall: value.iosInstall });
    }).catch(error => { if (!controller.signal.aborted && !(error instanceof ApiAbortError)) setMessage({ severity: 'error', text: 'دریافت تنظیمات انجام نشد.' }); });
    return () => controller.abort();
  }, [reload]);
  function move(index: number, offset: number) {
    setDraft(current => {
      const next = [...current.quickLinks];
      let target = index + offset;
      while (target >= 0 && target < next.length && next[target]!.group !== next[index]!.group) target += offset;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target]!, next[index]!];
      return { ...current, quickLinks: next };
    });
  }
  function moveGroup(index: number, offset: number) {
    setDraft(current => {
      const groups = [...current.groups];
      const target = index + offset;
      if (target < 0 || target >= groups.length) return current;
      [groups[index], groups[target]] = [groups[target]!, groups[index]!];
      return { ...current, groups };
    });
  }
  function directions(patch: Partial<FooterExternalLink>) {
    setDraft(current => ({ ...current, directions: { ...current.directions, ...patch } }));
  }
  function appLink(provider: FooterAppProvider, patch: Partial<FooterExternalLink>) {
    setDraft(current => ({ ...current, androidApps: current.androidApps.map(item => item.provider === provider ? { ...item, ...patch } : item) }));
  }
  function moveApp(index: number, offset: number) {
    setDraft(current => {
      const androidApps = [...current.androidApps];
      const target = index + offset;
      if (target < 0 || target >= androidApps.length) return current;
      [androidApps[index], androidApps[target]] = [androidApps[target]!, androidApps[index]!];
      return { ...current, androidApps };
    });
  }
  const normalized = normalizeStorefrontFooter(draft);
  const dirty = config && JSON.stringify(draft) !== JSON.stringify({ groups: config.groups, quickLinks: config.quickLinks, directions: config.directions, androidApps: config.androidApps, iosInstall: config.iosInstall });
  async function save() {
    if (!config || !normalized || busy) return;
    setBusy(true); setMessage(null);
    try {
      const saved = await saveStorefrontFooter({ expectedVersion: config.version, ...normalized });
      setConfig(saved); setDraft({ groups: saved.groups, quickLinks: saved.quickLinks, directions: saved.directions, androidApps: saved.androidApps, iosInstall: saved.iosInstall });
      setMessage({ severity: 'success', text: 'پابرگ ذخیره شد؛ تغییرات پس از بازخوانی کش نمایش داده می‌شوند.' });
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'STALE_VERSION') {
        setConfig(null); setReload(value => value + 1);
        setMessage({ severity: 'error', text: 'تنظیمات هم‌زمان تغییر کرده‌اند. نسخهٔ تازه را دوباره بررسی کنید.' });
      } else setMessage({ severity: 'error', text: error instanceof ApiClientError && ['FRESH_AUTH_REQUIRED', 'AUTH_REAUTHENTICATION_REQUIRED'].includes(error.code) ? 'برای ذخیره، ورود دومرحله‌ای تازه لازم است.' : 'نتیجهٔ ذخیره مشخص نیست؛ پیش از تلاش دوباره صفحه را بازخوانی کنید.' });
    } finally { setBusy(false); }
  }
  return <Stack gap={3}>
    <PageHeader title="پیوندها و پابرگ فروشگاه" description="عنوان، ترتیب و نمایش پیوندهای ثابت فروشگاه، مسیریابی فروشگاه و پیشنهاد اختیاری برنامهٔ اندروید را مدیریت کنید." breadcrumbs={[{ label: 'تنظیمات', href: '/settings' }, { label: 'پابرگ' }]} />
    {config ? <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}><Stack gap={2}>
      <Typography variant="h6">دسترسی سریع</Typography>
      <Alert severity="info">مقصدهای داخلی ثابت و معتبرند. پیوند مقالات فقط در صورت وجود مقالهٔ منتشرشده نمایش داده می‌شود.</Alert>
      {draft.groups.map((group, index) => <Paper key={group.id} variant="outlined" sx={{ p: 2 }}><Stack gap={1.5}>
        <Stack direction={{ xs: 'column', md: 'row' }} gap={1} alignItems={{ md: 'center' }}>
          <TextField label="عنوان گروه" size="small" fullWidth value={group.label} disabled={busy} inputProps={{ maxLength: 60 }} onChange={event => setDraft(current => ({ ...current, groups: current.groups.map(entry => entry.id === group.id ? { ...entry, label: event.target.value } : entry) }))} />
          <Button disabled={busy || index === 0} aria-label={`بالا بردن گروه ${group.label}`} onClick={() => moveGroup(index, -1)}>بالا</Button>
          <Button disabled={busy || index === draft.groups.length - 1} aria-label={`پایین بردن گروه ${group.label}`} onClick={() => moveGroup(index, 1)}>پایین</Button>
        </Stack>
        {draft.quickLinks.map((item, index) => item.group !== group.id ? null : <Paper key={item.route} variant="outlined" sx={{ p: 1.5 }}><Stack direction={{ xs: 'column', md: 'row' }} gap={1} alignItems={{ md: 'center' }}>
        <TextField value={item.label} label={`عنوان ${defaultStorefrontFooter().quickLinks.find(link => link.route === item.route)?.label ?? item.route}`} size="small" fullWidth disabled={busy} inputProps={{ maxLength: 60 }} onChange={event => setDraft(current => ({ ...current, quickLinks: current.quickLinks.map(link => link.route === item.route ? { ...link, label: event.target.value } : link) }))} />
        <TextField select label="گروه" size="small" value={item.group} disabled={busy} sx={{ minWidth: 180 }} onChange={event => setDraft(current => ({ ...current, quickLinks: current.quickLinks.map(link => link.route === item.route ? { ...link, group: event.target.value as FooterGroup } : link) }))}>
          {draft.groups.map(entry => <MenuItem key={entry.id} value={entry.id}>{entry.label}</MenuItem>)}
        </TextField>
        <FormControlLabel label="نمایش" control={<Checkbox checked={item.enabled} disabled={busy} onChange={event => setDraft(current => ({ ...current, quickLinks: current.quickLinks.map(link => link.route === item.route ? { ...link, enabled: event.target.checked } : link) }))} />} />
        <Button disabled={busy || !draft.quickLinks.slice(0, index).some(link => link.group === item.group)} aria-label={`بالا بردن ${item.label}`} onClick={() => move(index, -1)}>بالا</Button>
        <Button disabled={busy || !draft.quickLinks.slice(index + 1).some(link => link.group === item.group)} aria-label={`پایین بردن ${item.label}`} onClick={() => move(index, 1)}>پایین</Button>
      </Stack></Paper>)}
      </Stack></Paper>)}
      <Paper variant="outlined" sx={{ p: 2 }}><Stack gap={2}>
        <Typography variant="h6">مسیریابی فروشگاه</Typography>
        <FormControlLabel label="نمایش" control={<Checkbox checked={draft.directions.enabled} disabled={busy} onChange={event => directions({ enabled: event.target.checked })} />} />
        <TextField size="small" label="عنوان مسیریابی" value={draft.directions.label} disabled={busy} inputProps={{ maxLength: 60 }} onChange={event => directions({ label: event.target.value })} />
        <TextField size="small" label="نشانی HTTPS مسیریابی" value={draft.directions.url} disabled={busy} inputProps={{ dir: 'ltr', maxLength: 700 }} onChange={event => directions({ url: event.target.value })} helperText="پیوند دقیق مکان را از گوگل‌مپ، نشان یا بلد وارد کنید. هیچ نقشه یا مکانی خودکار ایجاد نمی‌شود." />
      </Stack></Paper>
      <Paper variant="outlined" sx={{ p: 2 }}><Stack gap={2}>
        <Typography variant="h6">برنامهٔ اندروید</Typography>
        <Alert severity="info">هر فروشگاه برنامه مستقل است. فقط پس از تأیید انتشار واقعی، نشانی رسمی برنامه با بستهٔ com.iraniyaragh.app را وارد و نمایش آن را فعال کنید. پیوندها فقط در مرورگر اندروید دیده می‌شوند.</Alert>
        {draft.androidApps.map((item, index) => <Paper key={item.provider} variant="outlined" sx={{ p: 2 }}><Stack gap={1.5}>
          <Typography fontWeight={700}>{APP_PROVIDER_LABELS[item.provider]}</Typography>
          <FormControlLabel label={`نمایش ${APP_PROVIDER_LABELS[item.provider]}`} control={<Checkbox checked={item.enabled} disabled={busy} onChange={event => appLink(item.provider, { enabled: event.target.checked })} />} />
          <TextField size="small" label={`عنوان ${APP_PROVIDER_LABELS[item.provider]}`} value={item.label} disabled={busy} inputProps={{ maxLength: 60 }} onChange={event => appLink(item.provider, { label: event.target.value })} />
          <TextField size="small" label={`نشانی HTTPS ${APP_PROVIDER_LABELS[item.provider]}`} value={item.url} disabled={busy} inputProps={{ dir: 'ltr', maxLength: 700 }} onChange={event => appLink(item.provider, { url: event.target.value })} helperText="فقط پیوند رسمی همین برنامه، بدون پارامتر اضافی یا فایل نصب مستقیم." />
          <Stack direction="row" gap={1}><Button disabled={busy || index === 0} aria-label={`بالا بردن ${APP_PROVIDER_LABELS[item.provider]}`} onClick={() => moveApp(index, -1)}>بالا</Button><Button disabled={busy || index === draft.androidApps.length - 1} aria-label={`پایین بردن ${APP_PROVIDER_LABELS[item.provider]}`} onClick={() => moveApp(index, 1)}>پایین</Button></Stack>
        </Stack></Paper>)}
      </Stack></Paper>
      <Paper variant="outlined" sx={{ p: 2 }}><Stack gap={2}>
        <Typography variant="h6">نصب از Safari (آیفون و آیپد)</Typography>
        <Alert severity="info">فقط راهنمای افزودن وب‌اپ به صفحهٔ اصلی، در مرورگر آیفون و آیپد نمایش داده می‌شود. در نسخهٔ نصب‌شده مخفی است؛ نصب خودکار، اپ‌استور یا خرید آفلاین فعال نمی‌شود.</Alert>
        <FormControlLabel label="نمایش راهنمای آیفون و آیپد" control={<Checkbox checked={draft.iosInstall.enabled} disabled={busy} onChange={event => setDraft(current => ({ ...current, iosInstall: { ...current.iosInstall, enabled: event.target.checked } }))} />} />
        <TextField size="small" label="عنوان راهنمای آیفون و آیپد" value={draft.iosInstall.label} disabled={busy} inputProps={{ maxLength: 60 }} onChange={event => setDraft(current => ({ ...current, iosInstall: { ...current.iosInstall, label: event.target.value } }))} />
      </Stack></Paper>
      {!normalized && <Alert severity="warning">عنوان‌ها و نشانی‌های اختیاری را بررسی کنید. برای فعال‌سازی نشانی معتبر لازم است.</Alert>}
      <Stack direction="row" gap={1}><Button disabled={busy || !dirty || !normalized} variant="contained" onClick={() => void save()}>{busy ? 'در حال ذخیره…' : 'ذخیره و انتشار'}</Button><Button disabled={busy} onClick={() => setDraft(defaultStorefrontFooter())}>بازنشانی پیش‌فرض</Button></Stack>
      <Typography variant="caption">نسخهٔ {config.version}</Typography>
    </Stack></Paper> : <><Typography role="status">در حال دریافت تنظیمات…</Typography><Button onClick={() => setReload(value => value + 1)}>تلاش دوباره</Button></>}
    {message && <Alert severity={message.severity}>{message.text}</Alert>}
  </Stack>;
}
