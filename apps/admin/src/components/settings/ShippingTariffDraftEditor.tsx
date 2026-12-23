'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ApiClientError } from '@/lib/api/client';
import { shippingTariffsApi, TARIFF_CLASSES, type TariffDraftInput, type TariffReference } from '@/lib/settings/shipping-tariffs-api';
import { buildTariffDraft, emptyCharge, emptyTariffDraft, emptyZone, type TariffDraft } from '@/lib/settings/shipping-tariff-input';

const limits = [
  ['maxOuterLengthMm', 'حداکثر طول (میلی‌متر)'], ['maxOuterWidthMm', 'حداکثر عرض (میلی‌متر)'], ['maxOuterHeightMm', 'حداکثر ارتفاع (میلی‌متر)'],
  ['maxGrossWeightGrams', 'حداکثر وزن ناخالص (گرم)'], ['minChargeableWeightGrams', 'حداقل وزن مبنای هزینه (گرم)'],
  ['maxChargeableWeightGrams', 'حداکثر وزن مبنای هزینه (گرم)'], ['maxQuoteAmountRial', 'سقف مبلغ مستند (ریال)'], ['billingIncrementGrams', 'گام گرد کردن رو به بالا (گرم)'],
] as const;
const classLabels = { STANDARD: 'عادی', HEAVY: 'سنگین', LONG: 'طویل', BULKY: 'حجیم', FRAGILE: 'حساس', FREIGHT_ONLY: 'فقط باربری' };
function replace<T>(items: T[], index: number, item: T) { return items.map((old, i) => i === index ? item : old); }

export function ShippingTariffDraftEditor({ reference, onLock, onRecorded, onConflict }: { reference: TariffReference; onLock: (locked: boolean) => void; onRecorded: () => void; onConflict: () => void }) {
  const [form, setForm] = useState(emptyTariffDraft);
  const [review, setReview] = useState<TariffDraftInput | null>(null);
  const [pending, setPending] = useState<{ input: TariffDraftInput; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const lock = useRef(false);
  useEffect(() => () => controller.current?.abort(), []);
  function change<K extends keyof TariffDraft>(key: K, value: TariffDraft[K]) { if (disabled) return; setForm(old => ({ ...old, [key]: value })); setReview(null); }
  const disabled = busy || !!pending || !!review;
  function preview() {
    try { setReview(buildTariffDraft(reference, form)); setError(''); onLock(true); }
    catch (e) { setError(e instanceof Error ? e.message : 'پیش‌نویس معتبر نیست.'); }
  }
  async function submit() {
    if (lock.current || (!review && !pending)) return;
    const command = pending ?? { input: review!, key: crypto.randomUUID() };
    lock.current = true; setPending(command); setBusy(true); setError(''); onLock(true);
    const abort = new AbortController(); controller.current = abort;
    try {
      const result = await shippingTariffsApi.draft(command.input, command.key, abort.signal);
      if (abort.signal.aborted) return;
      if (result.status !== 'DRAFT' || result.quoteEligible !== false) throw new Error('نتیجه پیش‌نویس تأیید نشد.');
      onRecorded();
    } catch (e) {
      if (abort.signal.aborted) return;
      if (e instanceof ApiClientError && e.statusCode === 409) { onConflict(); return; }
      if (e instanceof ApiClientError && e.statusCode === 400) {
        setPending(null); setReview(null); onLock(false);
      }
      setError(e instanceof Error ? e.message : 'نتیجه ثبت مشخص نیست.');
    } finally { lock.current = false; if (!abort.signal.aborted) setBusy(false); }
  }
  return <Stack spacing={2} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } }}>
    <Typography variant="h6">ثبت مستندات تعرفه غیرفعال</Typography>
    <Alert severity="warning">مرجع فعلی سرور: خانواده {reference.packageCode}/{reference.originProvinceId}/{reference.originCityId}، نسخه تعرفه {reference.expectedRevision ?? 'بدون سابقه'}، نسخه بسته {reference.packageRevision} ({reference.packageStatus === 'DRAFT' ? 'پیش‌نویس' : 'تأیید فیزیکی'}), جغرافیا {reference.geographyVersion}. مستند هزینهٔ بسته‌بندی در این مرحله در دسترس نیست؛ تأیید تعرفه و استعلام خرید غیرفعال‌اند. روش فعلی: {reference.methodActive ? 'فعال' : 'غیرفعال'}.</Alert>
    <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>شناسه سیاست روش: {reference.methodPolicyRevision} · شناسه نسخه بسته: {reference.packageRevisionId}</Typography>
    <Typography variant="body2">بسته فعلی: وزن خالی {reference.packageLimits.emptyWeightGrams}، سقف ناخالص {reference.packageLimits.maxGrossWeightGrams} گرم؛ ابعاد {reference.packageLimits.outerLengthMm} × {reference.packageLimits.outerWidthMm} × {reference.packageLimits.outerHeightMm} میلی‌متر</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    <Box component="fieldset" disabled={disabled} sx={{ border: 0, m: 0, p: 0 }}>
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          <TextField label="مرجع مستند تعرفه" value={form.sourceReference} onChange={e => change('sourceReference', e.target.value)} inputProps={{ maxLength: 160 }} helperText="شناسه داخلی غیرحساس؛ نه رمز یا اطلاعات شخصی." />
          <TextField label="علت ثبت" value={form.reason} onChange={e => change('reason', e.target.value)} inputProps={{ maxLength: 500 }} />
          <TextField label="شروع اعتبار" type="datetime-local" InputLabelProps={{ shrink: true }} value={form.startsAt} onChange={e => change('startsAt', e.target.value)} />
          <TextField label="پایان اعتبار" type="datetime-local" InputLabelProps={{ shrink: true }} value={form.endsAt} onChange={e => change('endsAt', e.target.value)} />
          {limits.map(([key, title]) => <TextField key={key} label={title} value={form[key]} onChange={e => change(key, e.target.value)} inputProps={{ inputMode: 'numeric', dir: 'ltr', maxLength: 19 }} />)}
          <TextField select label="مبنای وزن هزینه" value={form.ratingBasis} onChange={e => change('ratingBasis', e.target.value as TariffDraft['ratingBasis'])}>
            <MenuItem value="">انتخاب کنید</MenuItem><MenuItem value="ACTUAL_ONLY">فقط وزن واقعی</MenuItem><MenuItem value="MAX_ACTUAL_VOLUMETRIC">بیشترین وزن واقعی و حجمی</MenuItem>
          </TextField>
          {form.ratingBasis === 'MAX_ACTUAL_VOLUMETRIC' && <TextField label="ضریب حجمی (سانتی‌متر مکعب بر کیلوگرم)" value={form.volumetricDivisorCm3PerKg} onChange={e => change('volumetricDivisorCm3PerKg', e.target.value)} inputProps={{ inputMode: 'numeric' }} />}
        </Box>
        <Typography>کلاس‌های حمل مجاز (مطابق بسته)</Typography>
        <Stack direction="row" flexWrap="wrap">{TARIFF_CLASSES.map(c => <FormControlLabel key={c} label={classLabels[c]} control={<Checkbox disabled={disabled || !reference.packageLimits.allowedClasses.includes(c)} checked={form.allowedClasses.includes(c)} onChange={e => change('allowedClasses', e.target.checked ? [...form.allowedClasses, c] : form.allowedClasses.filter(v => v !== c))} />} />)}</Stack>
        <Typography fontWeight="bold">مناطق دقیق، مقصدها و پله‌های وزن</Typography>
        {form.zones.map((zone, i) => {
          const update = (patch: Partial<typeof zone>) => change('zones', replace(form.zones, i, { ...zone, ...patch }));
          return <Stack key={i} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', p: 1.5, borderRadius: 1 }}>
            <Typography fontWeight="bold">منطقه {i + 1}</Typography>
            <TextField label={`کد منطقه ${i + 1}`} value={zone.code} onChange={e => update({ code: e.target.value })} inputProps={{ maxLength: 40 }} />
            <TextField select label={`فرمول منطقه ${i + 1}`} value={zone.formula} onChange={e => update({ formula: e.target.value as typeof zone.formula, baseRateRial: '' })}>
              <MenuItem value="">انتخاب کنید</MenuItem><MenuItem value="TIER_TOTAL">مبلغ کامل هر پله</MenuItem><MenuItem value="BASE_PLUS_TIER">پایه + مبلغ پله</MenuItem>
            </TextField>
            {zone.formula === 'BASE_PLUS_TIER' && <TextField label={`مبلغ پایه منطقه ${i + 1} (ریال)`} value={zone.baseRateRial} onChange={e => update({ baseRateRial: e.target.value })} inputProps={{ inputMode: 'numeric' }} />}
            {zone.destinations.map((d, j) => <Stack key={j} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField label={`استان مقصد ${i + 1}-${j + 1}`} value={d.provinceId} onChange={e => update({ destinations: replace(zone.destinations, j, { ...d, provinceId: e.target.value }) })} inputProps={{ maxLength: 40 }} />
              <TextField label={`شهر مقصد ${i + 1}-${j + 1}`} value={d.cityId} onChange={e => update({ destinations: replace(zone.destinations, j, { ...d, cityId: e.target.value }) })} inputProps={{ maxLength: 40 }} />
              <Button disabled={zone.destinations.length === 1 || disabled} onClick={() => update({ destinations: zone.destinations.filter((_, n) => n !== j) })}>حذف مقصد</Button>
            </Stack>)}
            <Button disabled={disabled || form.zones.reduce((n, z) => n + z.destinations.length, 0) >= 5000} onClick={() => update({ destinations: [...zone.destinations, { provinceId: '', cityId: '' }] })}>افزودن مقصد</Button>
            {zone.tiers.map((tier,j) => <Stack key={j} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField label={`تا وزن پله ${i + 1}-${j + 1} (گرم)`} value={tier.upperInclusiveGrams} onChange={e => update({ tiers: replace(zone.tiers, j, { ...tier, upperInclusiveGrams: e.target.value }) })} inputProps={{ inputMode: 'numeric' }} />
              <TextField label={`مبلغ پله ${i + 1}-${j + 1} (ریال)`} value={tier.rateRial} onChange={e => update({ tiers: replace(zone.tiers, j, { ...tier, rateRial: e.target.value }) })} inputProps={{ inputMode: 'numeric' }} />
              <Button disabled={zone.tiers.length === 1 || disabled} onClick={() => update({ tiers: zone.tiers.filter((_, n) => n !== j) })}>حذف پله</Button>
            </Stack>)}
            <Button disabled={disabled || zone.tiers.length >= 100} onClick={() => update({ tiers: [...zone.tiers, { upperInclusiveGrams: '', rateRial: '' }] })}>افزودن پله</Button>
            <Button disabled={form.zones.length === 1 || disabled} onClick={() => change('zones', form.zones.filter((_, n) => n !== i))}>حذف منطقه</Button>
          </Stack>;
        })}
        <Button disabled={disabled || form.zones.length >= 64} onClick={() => change('zones', [...form.zones, emptyZone()])}>افزودن منطقه</Button>
        <Typography fontWeight="bold">هزینه‌های اضافی مستند (اختیاری)</Typography>
        {form.charges.map((charge,i) => {
          const update = (patch: Partial<typeof charge>) => change('charges', replace(form.charges, i, { ...charge, ...patch }));
          return <Stack key={i} spacing={1} sx={{ border: '1px solid', borderColor: 'divider', p: 1.5 }}>
            <TextField label={`کد هزینه ${i + 1}`} value={charge.key} onChange={e => update({ key: e.target.value })} helperText="PACKAGING، INSURANCE یا ADDITIONAL:CODE" inputProps={{ maxLength: 64 }} />
            <TextField select label={`نوع هزینه ${i + 1}`} value={charge.treatment} onChange={e => update({ treatment: e.target.value as typeof charge.treatment, amountRial: '' })}>
              <MenuItem value="">انتخاب کنید</MenuItem><MenuItem value="CARRIER_INCLUDED">در مبلغ حامل لحاظ شده</MenuItem><MenuItem value="SEPARATE">هزینه جداگانه مستند</MenuItem>
            </TextField>
            {charge.treatment === 'SEPARATE' && <TextField label={`مبلغ هزینه ${i + 1} (ریال)`} value={charge.amountRial} onChange={e => update({ amountRial: e.target.value })} inputProps={{ inputMode: 'numeric' }} />}
            <TextField label={`مرجع مستند هزینه ${i + 1}`} value={charge.approvalReference} onChange={e => update({ approvalReference: e.target.value })} inputProps={{ maxLength: 160 }} />
            <Button disabled={disabled} onClick={() => change('charges', form.charges.filter((_, n) => n !== i))}>حذف هزینه</Button>
          </Stack>;
        })}
        <Button disabled={disabled || form.charges.length >= 64} onClick={() => change('charges', [...form.charges, emptyCharge()])}>افزودن هزینه مستند</Button>
      </Stack>
    </Box>
    {!review && !pending && <Button variant="outlined" disabled={busy} onClick={preview}>مرور پیش‌نویس</Button>}
    {review && <Alert severity="info">مرور نهایی: {review.zones.length} منطقه، {review.zones.reduce((n,z) => n + z.destinations.length, 0)} مقصد، {review.charges.length} مستند هزینه. این ثبت صرفاً پیش‌نویس غیرفعال است.</Alert>}
    {pending && <Alert severity="warning">نتیجه ثبت ممکن است نامشخص باشد. تلاش دوباره فقط با همان درخواست و شناسه انجام می‌شود.</Alert>}
    {review && !pending && <Button disabled={busy} onClick={() => { setReview(null); onLock(false); }}>بازگشت به ویرایش</Button>}
    {(review || pending) && <Button variant="contained" disabled={busy} onClick={() => void submit()}>{pending ? 'تلاش مجدد همان ثبت' : 'ثبت پیش‌نویس غیرفعال'}</Button>}
  </Stack>;
}
