'use client';

import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ProductVariant, ProductVariantUpdateRequest, ShippingClass } from '@iranyaragh/contracts';
import { DialogCloseButton } from '@/components/ui/DialogCloseButton';
import { FormField } from '@/components/ui/FormField';
import { useFeedback } from '@/components/ui/FeedbackProvider';
import { ApiClientError } from '@/lib/api/client';
import { updateVariant } from '@/lib/catalog/catalog-api';
import { toAsciiDigits } from '@/lib/orders/staff-order-input';

type NumericKey = 'weightGrams' | 'lengthCm' | 'widthCm' | 'heightCm' | 'lengthMm' | 'widthMm' | 'heightMm';
const POSITIVE_INTEGER = /^\d{1,10}$/u;
const MAX_INT = 2_147_483_647;
const LEGACY_KEYS = ['weightGrams', 'lengthCm', 'widthCm', 'heightCm'] as const;
const MEASURED_KEYS = ['weightGrams', 'lengthMm', 'widthMm', 'heightMm'] as const;
const NUMERIC_LABELS: Record<NumericKey, string> = {
  weightGrams: 'وزن (گرم)', lengthCm: 'طول (سانتیمتر)', widthCm: 'عرض (سانتیمتر)', heightCm: 'ارتفاع (سانتیمتر)',
  lengthMm: 'طول (میلی‌متر)', widthMm: 'عرض (میلی‌متر)', heightMm: 'ارتفاع (میلی‌متر)',
};
const SHIPPING_CLASSES: Record<ShippingClass, string> = {
  STANDARD: 'عادی', HEAVY: 'سنگین', LONG: 'طویل', BULKY: 'حجیم', FRAGILE: 'شکننده', RESTRICTED: 'دارای محدودیت', FREIGHT_ONLY: 'فقط باربری',
};
function recordedValue(variant: ProductVariant, key: NumericKey): string {
  const value = key === 'weightGrams' ? variant.weightGrams : key === 'lengthCm' || key === 'widthCm' || key === 'heightCm'
    ? variant.dimensions?.[key] : variant.logistics?.[key];
  return value == null ? '' : String(value);
}
function validPositive(value: string) {
  return POSITIVE_INTEGER.test(value) && Number(value) > 0 && Number(value) <= MAX_INT;
}
const formatMeasuredAt = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });

export function VariantEditDialog({
  variant,
  onSaved,
  onClose,
}: {
  variant: ProductVariant;
  onSaved: () => void;
  onClose: () => void;
}) {
  const feedback = useFeedback();
  const [barcode, setBarcode] = useState(variant.barcode ?? '');
  const [title, setTitle] = useState(variant.title ?? '');
  const modern = variant.logistics !== undefined;
  const verified = variant.logistics?.measurementStatus === 'VERIFIED';
  const keys: readonly NumericKey[] = modern ? MEASURED_KEYS : LEGACY_KEYS;
  // Unverified server values may be projections from legacy cm. Never prefill them as measured mm.
  const [numeric, setNumeric] = useState<Partial<Record<NumericKey, string>>>(() => Object.fromEntries(keys.map(key =>
    [key, modern && !verified ? '' : recordedValue(variant, key)])));
  const [dirtyNumeric, setDirtyNumeric] = useState<Partial<Record<NumericKey, boolean>>>({});
  const [shippingClass, setShippingClass] = useState<ShippingClass | ''>(verified ? variant.logistics?.shippingClass ?? '' : '');
  const [classDirty, setClassDirty] = useState(false);
  const [verify, setVerify] = useState(false);
  const canVerify = MEASURED_KEYS.every(key => validPositive((numeric[key] ?? '').trim())) && shippingClass !== '';
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);

  function setNumericField(key: NumericKey, value: string) {
    const digits = modern ? toAsciiDigits(value) : value.replace(/[^\d]/g, '');
    setNumeric((current) => ({ ...current, [key]: digits }));
    setDirtyNumeric((current) => ({ ...current, [key]: true }));
    setVerify(false);
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  }
  function selectClass(value: ShippingClass | '') {
    setShippingClass(value);
    setClassDirty(true);
    setVerify(false);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const errors: Record<string, string | undefined> = {};
    for (const key of keys) {
      const value = (numeric[key] ?? '').trim();
      if ((dirtyNumeric[key] || verify) && value && !(modern ? validPositive(value) : POSITIVE_INTEGER.test(value))) {
        errors[key] = modern ? 'عدد صحیح مثبت تا ۲٬۱۴۷٬۴۸۳٬۶۴۷ وارد کنید؛ مقدار نامعلوم را خالی بگذارید.' : 'فقط عدد صحیح مثبت مجاز است.';
      }
    }
    if (verify && !canVerify) errors.verify = 'برای تأیید، وزن، سه بُعد دقیق و کلاس حمل را وارد کنید.';
    setFieldErrors(errors);
    if (Object.values(errors).some(Boolean)) return;

    const input: ProductVariantUpdateRequest = { expectedVersion: variant.version ?? 0 };
    if (barcode.trim() !== (variant.barcode ?? '')) input.barcode = barcode.trim() || null;
    if (title.trim() !== (variant.title ?? '')) input.title = title.trim() || null;
    let measurementChanged = false;
    for (const key of keys) {
      const current = (numeric[key] ?? '').trim();
      if (verify || dirtyNumeric[key] && (modern && !verified || current !== recordedValue(variant, key))) {
        input[key] = current ? Number(current) : null;
        measurementChanged = true;
      }
    }
    if (modern && (verify || classDirty && (!verified || shippingClass !== (variant.logistics?.shippingClass ?? '')))) {
      input.shippingClass = shippingClass || null;
      measurementChanged = true;
    }
    if (modern && measurementChanged) input.verifyLogistics = verify;
    if (Object.keys(input).length === 1) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      await updateVariant(variant.id, input);
      feedback.success(`ویرایش تنوع «${variant.sku}» ثبت شد.`);
      onSaved();
      onClose();
    } catch (error) {
      feedback.error(error instanceof ApiClientError ? error.message : 'ویرایش تنوع ناموفق بود؛ دوباره تلاش کنید.');
    } finally {
      setSaving(false);
    }
  }

  const titleId = 'variant-edit-title';

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" scroll="body" aria-labelledby={titleId}>
      <DialogCloseButton onClick={onClose} disabled={saving} />
      <Box component="form" onSubmit={handleSubmit} noValidate>
        <DialogContent>
          <DialogTitle id={titleId} sx={{ p: 0, mb: 2 }}>
            ویرایش تنوع
          </DialogTitle>
          <Typography variant="body2" color="text.secondary" dir="ltr" textAlign="start">
            {variant.sku}
          </Typography>
          <Stack spacing={2.5} sx={{ mt: 3 }}>
            <FormField label="بارکد" htmlFor="variant-edit-barcode" helperText="اختیاری">
              <TextField
                id="variant-edit-barcode"
                size="small"
                dir="ltr"
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
              />
            </FormField>
            <FormField label="عنوان تنوع" htmlFor="variant-edit-title-field" helperText="اختیاری — مثلاً «طلایی»">
              <TextField
                id="variant-edit-title-field"
                size="small"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </FormField>
            {modern && <Alert severity={verified ? 'success' : 'warning'}>
              {verified ? 'اندازه‌گیری تأییدشده' : 'اطلاعات لجستیکی تأیید نشده است'}
              {verified && variant.logistics?.measuredAt && Number.isFinite(Date.parse(variant.logistics.measuredAt)) &&
                <Typography variant="body2">آخرین اندازه‌گیری: {formatMeasuredAt.format(new Date(variant.logistics.measuredAt))}</Typography>}
              <Typography variant="body2">{verified ? 'هر تغییر اندازه‌ها یا کلاس حمل بدون تأیید دوباره، اعتبار اندازه‌گیری را لغو می‌کند.' : 'اعداد قبلی ممکن است از اطلاعات سانتی‌متری قدیمی آمده باشند. اندازه‌های واقعی را وارد کنید. فیلد دست‌نخورده، مقدار قبلی را تغییر نمی‌دهد.'}</Typography>
            </Alert>}
            <Stack direction={{ xs: 'column', sm: modern ? 'column' : 'row' }} spacing={2}>
              {keys.map((key) => {
                const prior = recordedValue(variant, key);
                return <Stack key={key} spacing={0.5} flex={1}>
                  <FormField
                    label={modern && key === 'weightGrams' ? 'وزن خالص (گرم)' : NUMERIC_LABELS[key]}
                    htmlFor={`variant-edit-${key}`}
                    error={Boolean(fieldErrors[key])}
                    errorText={fieldErrors[key]}
                    helperText={modern && !verified ? prior ? `مقدار قبلی (تأیید نشده): ${prior}` : 'مقدار نامعلوم؛ اندازه‌گیری نشده است.' : undefined}
                    disabled={saving}
                  >
                    <TextField id={`variant-edit-${key}`} size="small" dir="ltr" inputMode="numeric" value={numeric[key] ?? ''}
                      onChange={(event) => setNumericField(key, event.target.value)} />
                  </FormField>
                  {modern && !verified && prior && <Button size="small" sx={{ alignSelf: 'flex-start' }} disabled={saving}
                    onClick={() => setNumericField(key, '')}>{dirtyNumeric[key] && !numeric[key] ? 'حذف در ذخیره بعدی' : `پاک کردن مقدار قبلی ${NUMERIC_LABELS[key]}`}</Button>}
                </Stack>;
              })}
            </Stack>
            {modern && <>
              <FormField label="کلاس حمل" htmlFor="variant-edit-shipping-class" disabled={saving}
                helperText={!verified && variant.logistics?.shippingClass ? `کلاس قبلی (تأیید نشده): ${SHIPPING_CLASSES[variant.logistics.shippingClass]}` : undefined}>
                <TextField id="variant-edit-shipping-class" size="small" select slotProps={{ select: { native: true } }} value={shippingClass}
                  onChange={event => selectClass(event.target.value as ShippingClass | '')}>
                  <option value="">نامشخص</option>
                  {Object.entries(SHIPPING_CLASSES).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </TextField>
              </FormField>
              {!verified && variant.logistics?.shippingClass && <Button size="small" sx={{ alignSelf: 'flex-start' }} disabled={saving}
                onClick={() => selectClass('')}>{classDirty && !shippingClass ? 'حذف کلاس در ذخیره بعدی' : 'پاک کردن کلاس حمل قبلی'}</Button>}
              <FormControlLabel control={<Checkbox checked={verify} disabled={saving || !canVerify} onChange={event => setVerify(event.target.checked)} />}
                label="تمام اندازه‌ها را با اندازه‌گیری واقعی کالا و کلاس حمل را با بررسی کالا تأیید می‌کنم." />
              <Typography variant="caption" color="text.secondary">تأیید نیازمند وزن خالص، سه بُعد به میلی‌متر و کلاس حمل است. زمان تأیید توسط سرور ثبت می‌شود.</Typography>
              {fieldErrors.verify && <Alert severity="error">{fieldErrors.verify}</Alert>}
            </>}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'flex-end', gap: 1, px: 3, pb: 2 }}>
          <Button type="button" variant="outlined" color="secondary" onClick={onClose} disabled={saving}>
            انصراف
          </Button>
          <Button type="submit" variant="contained" disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {saving ? 'در حال ذخیره…' : 'ذخیره'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}