'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material';
import { formatRial } from '@/lib/orders/orders-labels';
import { shippingTariffsApi, type TariffCursor, type TariffDetail, type TariffFamily, type TariffReference, type TariffSummary } from '@/lib/settings/shipping-tariffs-api';
import { sameFamily, validFamily, validMethod } from '@/lib/settings/shipping-tariff-input';
import { ShippingTariffDraftEditor } from './ShippingTariffDraftEditor';

const initialFamily = { methodCode: '', packageCode: '', originProvinceId: '', originCityId: '' };
const labels = { methodCode: 'کد روش حمل', packageCode: 'کد بسته‌بندی', originProvinceId: 'شناسه استان مبدأ', originCityId: 'شناسه شهر مبدأ' } as const;
const states = { DRAFT: 'پیش‌نویس', APPROVED: 'سابقه تأییدشده (غیرفعال در خرید)', RETIRED: 'بازنشسته' };
const text = (e: unknown) => e instanceof Error ? e.message : 'عملیات تأیید نشد.';
const date = (value: string) => new Date(value).toLocaleString('fa-IR');

export function ShippingTariffCatalogSection({ canManage }: { canManage: boolean }) {
  // Parent must mount only with read permission and key by staff identity.
  const [method, setMethod] = useState('');
  const [queried, setQueried] = useState('');
  const [rows, setRows] = useState<TariffSummary[]>([]);
  const [cursor, setCursor] = useState<TariffCursor | null>(null);
  const [detail, setDetail] = useState<TariffDetail | null>(null);
  const [family, setFamily] = useState<TariffFamily>(initialFamily);
  const [reference, setReference] = useState<TariffReference | null>(null);
  const [busy, setBusy] = useState(false);
  const [draftLocked, setDraftLocked] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const active = useRef<AbortController | null>(null);
  const manager = useRef(canManage); manager.current = canManage;
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!canManage) {
      active.current?.abort(); setBusy(false); setDetail(null); setReference(null); setDraftLocked(false);
    }
  }, [canManage]);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError('');
    try { await operation(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(text(e)); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function load(code: string, page: TariffCursor | null, signal: AbortSignal) {
    const result = await shippingTariffsApi.list(code, page, signal);
    if (!signal.aborted) { setRows(old => page ? [...old, ...result.items] : result.items); setCursor(result.nextCursor); setQueried(code); }
  }
  function search() {
    if (!validMethod(method) || draftLocked) return;
    setRows([]); setCursor(null); setQueried(''); setDetail(null);
    void run(signal => load(method, null, signal));
  }
  function selectFamily(key: keyof TariffFamily, value: string) {
    if (draftLocked) return;
    active.current?.abort(); setBusy(false); setError(''); setReference(null); setDetail(null);
    setFamily(old => ({ ...old, [key]: value }));
  }
  function readReference() {
    if (!canManage || !validFamily(family) || draftLocked) return;
    setReference(null); setDetail(null);
    const selected = { ...family };
    void run(async signal => {
      const current = await shippingTariffsApi.reference(selected, signal);
      if (!signal.aborted && manager.current) {
        if (!sameFamily(selected, current) || current.approvalAvailable !== false || current.quoteEligible !== false || current.packageCostProvenance !== 'UNAVAILABLE') throw new Error('مرجع پیش‌نویس معتبر نیست.');
        setReference(current);
      }
    });
  }
  function onRecorded() {
    setReference(null); setDraftLocked(false); setDetail(null); setSuccess(true);
    // Refresh family heads using the existing query; replay may return a historical revision.
    if (queried) { setRows([]); setCursor(null); setQueried(''); void run(signal => load(queried, null, signal)); }
  }
  return <Paper variant="outlined" component="section" sx={{ p: { xs: 2, sm: 3 } }}><Stack spacing={2}>
    <Typography variant="h6" component="h2">پیش‌نویس تعرفه وابسته به وزن</Typography>
    <Alert severity="warning">صرفاً مستندات اپراتور؛ غیرفعال در خرید و فاقد تأیید حامل. تعرفه ثابت فعلی، پرداخت و سفارش‌ها تغییر نمی‌کنند.</Alert>
    {error && <Alert severity="error">{error}</Alert>}
    {success && <Alert severity="success">پیش‌نویس غیرفعال ثبت شد؛ تأیید و استفاده در خرید انجام نشده است.</Alert>}
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <TextField fullWidth disabled={draftLocked} label="کد روش برای فهرست تعرفه‌ها" value={method} onChange={e => {
        active.current?.abort(); setBusy(false); setMethod(e.target.value); setRows([]); setCursor(null); setQueried(''); setDetail(null); setError('');
      }} inputProps={{ maxLength: 64, dir: 'ltr' }} />
      <Button disabled={busy || draftLocked || !validMethod(method)} onClick={search}>دریافت فهرست</Button>
    </Stack>
    {queried && !rows.length && <Typography>برای این روش هیچ سابقه‌ای در فهرست ثبت نشده است.</Typography>}
    {rows.map(row => <Box key={row.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 2, overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">{row.packageCode} · {row.originProvinceId}/{row.originCityId} · نسخه {row.revision}</Typography>
      <Typography>{states[row.status]} · غیرقابل استفاده در خرید</Typography>
      <Typography>اعتبار مستند: {date(row.startsAt)} تا {date(row.endsAt)}</Typography>
      <Typography>سقف مستند مبلغ: {formatRial(row.maxQuoteAmountRial)} · مرجع جغرافیا: {row.geographyVersion}</Typography>
      {canManage && <Button disabled={busy || draftLocked} onClick={() => {
        setDetail(null); void run(async signal => {
          const value = await shippingTariffsApi.detail(row.id, signal);
          if (!signal.aborted && manager.current && value.id === row.id) setDetail(value);
        });
      }}>مشاهده جزئیات خصوصی نسخه {row.revision}</Button>}
    </Box>)}
    {cursor && <Button disabled={busy || draftLocked} onClick={() => void run(signal => load(queried, cursor, signal))}>خانواده‌های بعدی</Button>}
    {canManage && detail && <Box sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">مستندات خصوصی نسخه {detail.revision}</Typography>
      <Typography>مرجع مستند: {detail.sourceReference}</Typography>
      <Typography>ثبت‌کننده: {detail.recordedActorId} · علت: {detail.recordedReason}</Typography>
      <Typography>مرجع سابقه تأیید (نه تأیید خارجی): {detail.approvalReference ?? 'نامشخص'}</Typography>
      <Typography>سیاست روش: {detail.shippingMethodPolicyRevision} · نسخه بسته: {detail.packageRevisionId}</Typography>
      <Typography>وزن مبنا: {detail.ratingBasis} · ضریب حجمی: {detail.volumetricDivisorCm3PerKg ?? 'کاربرد ندارد'} · گرد کردن رو به بالا: {detail.billingIncrementGrams} گرم</Typography>
      <Typography>حداکثر ابعاد: {detail.maxOuterLengthMm} × {detail.maxOuterWidthMm} × {detail.maxOuterHeightMm} میلی‌متر · وزن ناخالص: {detail.maxGrossWeightGrams} گرم</Typography>
      {detail.zones.map(zone => <Box key={zone.code} component="details">
        <Typography component="summary">منطقه {zone.code} · {zone.destinations.length} مقصد · {zone.tiers.length} پله</Typography>
        <Typography>مبنای منطقه: {zone.formula} · پایه: {zone.baseRateRial === null ? 'در پله لحاظ شده' : formatRial(zone.baseRateRial)}</Typography>
        {zone.destinations.map(d => <Typography key={`${d.provinceId}/${d.cityId}`}>مقصد {d.provinceId}/{d.cityId}</Typography>)}
        {zone.tiers.map(t => <Typography key={t.upperInclusiveGrams}>تا {t.upperInclusiveGrams} گرم: {formatRial(t.rateRial)}</Typography>)}
      </Box>)}
      {detail.charges.map(c => <Typography key={c.key}>{c.key} · {c.treatment === 'CARRIER_INCLUDED' ? 'در تعرفه حامل لحاظ شده' : c.amountRial === null ? 'نامشخص' : formatRial(c.amountRial)} · مرجع مستند: {c.approvalReference}</Typography>)}
      <Button onClick={() => setDetail(null)}>بستن مستندات خصوصی</Button>
    </Box>}
    {canManage && <>
      <Typography fontWeight="bold">انتخاب خانواده دقیق برای پیش‌نویس جدید</Typography>
      <Alert severity="info">شناسه‌ها باید از روش و بسته موجود و مرجع واقعی استان/شهر گرفته شوند؛ مرجع و نسخه‌های لازم فقط از سرور دریافت می‌شوند.</Alert>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        {(Object.keys(labels) as (keyof TariffFamily)[]).map(key => <TextField key={key} disabled={draftLocked} label={labels[key]} value={family[key]} onChange={e => selectFamily(key, e.target.value)} inputProps={{ dir: 'ltr', maxLength: key.startsWith('origin') ? 40 : 64 }} />)}
      </Box>
      <Button disabled={busy || draftLocked || !validFamily(family)} onClick={readReference}>دریافت مرجع معتبر از سرور</Button>
      {reference && <ShippingTariffDraftEditor key={JSON.stringify(reference)} reference={reference} onLock={setDraftLocked} onRecorded={onRecorded} onConflict={() => { setReference(null); setDraftLocked(false); setError('مرجع تغییر کرده است؛ پیش از ثبت، مرجع جدید و داده‌ها را دوباره بررسی کنید.'); }} />}
    </>}
  </Stack></Paper>;
}
