'use client';

import { useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import type { ProductVariant, SkuPackingOrientation, SkuPackingStacking, SkuPackingMixing } from '@iranyaragh/contracts';
import { DialogCloseButton } from '@/components/ui/DialogCloseButton';
import { useFeedback } from '@/components/ui/FeedbackProvider';
import { ApiClientError } from '@/lib/api/client';
import { updateVariant } from '@/lib/catalog/catalog-api';
import { buildPackingUpdate, MEASUREMENT_FIELDS, MIXING, ORIENTATIONS, packingEditable, packingFields, STACKING, type MeasurementKey, type PackFields } from '@/lib/catalog/packing-evidence-input';

const dateFormat = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });
function PackEditor({ name, value, disabled, onChange }: { name: string; value: PackFields; disabled: boolean; onChange: (value: PackFields) => void }) {
  return <Stack spacing={2} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
    <Typography variant="subtitle1" fontWeight={700}>{name}</Typography>
    <FormControlLabel label={`تعداد ${name} مشخص است`} control={<Checkbox checked={value.known} disabled={disabled} onChange={(_, checked) => onChange({ ...value, known: checked })} />} />
    {value.known && <>
      <TextField label={`تعداد کالا در ${name} (عدد)`} inputProps={{ inputMode: 'numeric' }} value={value.units} disabled={disabled} onChange={event => onChange({ ...value, units: event.target.value })} />
      <FormControlLabel label={`ابعاد خارجی و وزن ناخالص ${name} اندازه‌گیری شده است`} control={<Checkbox checked={value.measured} disabled={disabled} onChange={(_, checked) => onChange({ ...value, measured: checked })} />} />
      {value.measured ? (Object.keys(MEASUREMENT_FIELDS) as MeasurementKey[]).map(field => <TextField key={field} label={`${name}: ${MEASUREMENT_FIELDS[field]}`} inputProps={{ inputMode: 'numeric' }} value={value.dimensions[field]} disabled={disabled} onChange={event => onChange({ ...value, dimensions: { ...value.dimensions, [field]: event.target.value } })} />) : <Typography variant="caption">وزن و ابعاد نامشخص؛ هیچ مقدار صفر یا تخمینی ثبت نمی‌شود.</Typography>}
    </>}
    {!value.known && <Typography variant="caption">اطلاعات این گروه نامشخص است. غیرفعال کردن گروه، داده‌های قبلی همان گروه را در صورت ذخیره حذف می‌کند.</Typography>}
  </Stack>;
}

export function VariantPackingDialog({ variant, onSaved, onClose }: { variant: ProductVariant; onSaved: () => void; onClose: () => void }) {
  const feedback = useFeedback();
  const [form, setForm] = useState(() => packingFields(variant.packing));
  const [verify, setVerify] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const editable = packingEditable(variant) && !stale;
  const disabled = !editable || saving;
  const mayVerify = editable && typeof buildPackingUpdate(form, variant, true) !== 'string';
  const measuredAt = variant.packing?.measuredAt;
  function change(partial: Partial<typeof form>) { setForm(previous => ({ ...previous, ...partial })); setVerify(false); setError(''); }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!editable || inFlight.current || variant.version === undefined) return;
    const packing = buildPackingUpdate(form, variant, verify);
    if (typeof packing === 'string') { setError(packing); return; }
    if (!verify && JSON.stringify(packing) === JSON.stringify(buildPackingUpdate(packingFields(variant.packing), variant, false))) { onClose(); return; }
    inFlight.current = true; setSaving(true); setError('');
    try {
      await updateVariant(variant.id, { expectedVersion: variant.version, packing });
      feedback.success('اطلاعات بسته‌بندی تنوع ثبت شد. این ثبت به معنی فعال شدن ارسال نیست.'); onSaved(); onClose();
    } catch (cause) {
      if (cause instanceof ApiClientError && cause.code === 'STALE_VERSION') { setStale(true); setError('نسخهٔ کالا تغییر کرده است. پنل را ببندید و اطلاعات تازه را بررسی کنید.'); }
      else setError(cause instanceof ApiClientError ? cause.message : 'ثبت بسته‌بندی تأیید نشد. وضعیت تازه را بررسی کنید.');
    } finally { inFlight.current = false; setSaving(false); }
  }
  return <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="packing-dialog-title">
    <DialogCloseButton disabled={saving} onClick={onClose} />
    <Box component="form" noValidate onSubmit={event => void submit(event)}>
      <DialogContent>
        <DialogTitle id="packing-dialog-title" sx={{ p: 0, mb: 2 }}>بسته‌بندی کارخانه‌ای و چیدمان</DialogTitle>
        <Stack spacing={2}>
          <Typography dir="ltr">{variant.sku}</Typography>
          <Alert severity={variant.packing?.measurementStatus === 'VERIFIED' ? 'success' : 'warning'}>
            {variant.packing?.measurementStatus === 'VERIFIED' ? 'شواهد ثبت‌شده تأیید شده است' : 'شواهد بسته‌بندی هنوز تأیید نشده است'}
            {measuredAt && Number.isFinite(Date.parse(measuredAt)) && <Typography>آخرین تأیید: {dateFormat.format(new Date(measuredAt))}</Typography>}
            <Typography variant="body2">تأیید شواهد بسته‌بندی به معنی تکمیل همه اطلاعات، پذیرش شرکت حمل یا فعال شدن محاسبه هزینه ارسال نیست.</Typography>
          </Alert>
          {!editable && <Alert severity="warning">ویرایش نیازمند واحد عددی (PIECE) تأییدشده و نسخهٔ فعلی از API پشتیبانی‌شده است. واحد ثبت‌شده: {variant.inventoryUnit ?? 'نامشخص'}.</Alert>}
          {variant.logistics?.measurementStatus !== 'VERIFIED' && <Alert severity="warning">ابتدا اندازه‌گیری خالص همین تنوع را در ویرایش تنوع تأیید کنید. ثبت اطلاعات بدون تأیید ممکن است، ولی تأیید بسته‌بندی مجاز نیست.</Alert>}
          <PackEditor name="بسته کارخانه" value={form.factoryPack} disabled={disabled} onChange={value => change({ factoryPack: value })} />
          <PackEditor name="کارتن کارخانه" value={form.carton} disabled={disabled} onChange={value => change({ carton: value })} />
          {form.carton.known && <TextField select slotProps={{ select: { native: true } }} label="کارتن شامل بسته‌های کامل کارخانه است؟" value={form.contains} disabled={disabled} onChange={event => change({ contains: event.target.value as typeof form.contains })}>
            <option value="">نامشخص</option><option value="yes">بله</option><option value="no">خیر</option>
          </TextField>}
          <FormControlLabel label="شرایط چیدمان و ترکیب کالا مشخص است" control={<Checkbox checked={form.handlingKnown} disabled={disabled} onChange={(_, checked) => change({ handlingKnown: checked })} />} />
          {form.handlingKnown && <>
            <TextField select slotProps={{ select: { native: true } }} label="جهت مجاز کالا" value={form.orientation} disabled={disabled} onChange={event => change({ orientation: event.target.value as SkuPackingOrientation | '' })}><option value="">انتخاب نشده</option>{Object.entries(ORIENTATIONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</TextField>
            <TextField select slotProps={{ select: { native: true } }} label="چیدمان و لایه‌بندی" value={form.stacking} disabled={disabled} onChange={event => change({ stacking: event.target.value as SkuPackingStacking | '' })}><option value="">انتخاب نشده</option>{Object.entries(STACKING).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</TextField>
            <TextField select slotProps={{ select: { native: true } }} label="روش ترکیب یا بسته‌بندی اختصاصی" value={form.mixing} disabled={disabled} onChange={event => change({ mixing: event.target.value as SkuPackingMixing | '' })}><option value="">انتخاب نشده</option>{Object.entries(MIXING).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</TextField>
            {form.mixing === 'SAME_GROUP' && <TextField label="شناسهٔ گروه سازگار (لاتین)" value={form.group} disabled={disabled} onChange={event => change({ group: event.target.value })} />}
          </>}
          <FormControlLabel label="اطلاعات واقعی بسته‌بندی و چیدمان را تأیید می‌کنم" control={<Checkbox checked={verify} disabled={disabled || !mayVerify} onChange={(_, checked) => setVerify(checked)} />} />
          <Typography variant="caption">هر تغییر بدون تأیید صریح، اعتبار شواهد را لغو می‌کند. اطلاعات نامشخص به‌صورت null نگهداری می‌شود.</Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={onClose} disabled={saving}>انصراف</Button><Button type="submit" variant="contained" disabled={disabled} startIcon={saving ? <CircularProgress size={16} /> : undefined}>ذخیره اطلاعات بسته‌بندی</Button></DialogActions>
    </Box>
  </Dialog>;
}
