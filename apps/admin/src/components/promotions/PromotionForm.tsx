'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { MAX_SHIPPING_PROMOTION_QUANTITY, type PromotionShippingMethodOption } from '@iranyaragh/contracts';
import type { PromotionAdmin, PromotionInput, PromotionKind, PromotionMode, PromotionTarget, PromotionTargetType } from '@iranyaragh/contracts';
import { getProduct, listBrands, listCategories, listProducts } from '@/lib/catalog/catalog-api';
import { listPromotionShippingMethods } from '@/lib/promotions/promotions-api';
import { ShippingGeographyFields } from './ShippingGeographyFields';
import { KIND_LABELS, MODE_LABELS, toLatinDigits } from '@/lib/promotions/promotion-labels';

type Option = { id: string; label: string };
type TierDraft = { key: number; minimumQuantity: string; unitPrice: string };
type BundleDraft = { variantId: string; quantity: string; label?: string };
const MAX_CONDITIONS = 12;
const TYPE_LABELS: Record<PromotionTargetType, string> = { PRODUCT: 'کالا', VARIANT: 'SKU', CATEGORY: 'دسته‌بندی', BRAND: 'برند' };

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
const money = (v: string) => {
  const n = toLatinDigits(v.trim());
  return n === '' ? null : n;
};
const intOrNull = (v: string) => {
  const n = toLatinDigits(v.trim());
  return n === '' ? null : Number(n);
};

export type PromotionFormProps = {
  initial: PromotionAdmin | null;
  busy: boolean;
  error: string | null;
  onSubmit: (input: PromotionInput) => void;
  onCancel: () => void;
  onSimulate?: (input: PromotionInput) => void;
};

export function PromotionForm({ initial, busy, error, onSubmit, onCancel, onSimulate }: PromotionFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [badgeText, setBadgeText] = useState(initial?.badgeText ?? '');
  const [kind, setKind] = useState<PromotionKind>(initial?.kind ?? 'PERCENTAGE');
  const [mode, setMode] = useState<PromotionMode>(initial?.mode ?? 'COUPON');
  const [percent, setPercent] = useState(initial?.percentBp ? String(initial.percentBp / 100) : '');
  const [amount, setAmount] = useState(initial?.amount ?? '');
  const [maxDiscount, setMaxDiscount] = useState(initial?.maxDiscount ?? '');
  const [minOrder, setMinOrder] = useState(initial?.minOrder ?? '');
  const [maxOrder, setMaxOrder] = useState(initial?.maxOrder ?? '');
  const [startsAt, setStartsAt] = useState(toLocalInput(initial?.startsAt ?? null));
  const [endsAt, setEndsAt] = useState(toLocalInput(initial?.endsAt ?? null));
  const [maxRedemptions, setMaxRedemptions] = useState(initial?.maxRedemptions?.toString() ?? '');
  const [perCustomer, setPerCustomer] = useState(initial?.perCustomerLimit?.toString() ?? '');
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(initial?.firstPurchaseOnly ?? false);
  const [customerId, setCustomerId] = useState(initial?.customerId ?? '');
  const [stackable, setStackable] = useState(initial?.stackable ?? false);
  const [priority, setPriority] = useState(String(initial?.priority ?? 100));
  const [shippingGeography, setShippingGeography] = useState(initial?.shippingGeography ?? null);
  const [shippingMinimum, setShippingMinimum] = useState(initial?.shippingMinimumQuantity?.toString() ?? '');
  const [shippingMethod, setShippingMethod] = useState(initial?.shippingMethodCode ?? '');
  const [shippingOptions, setShippingOptions] = useState<PromotionShippingMethodOption[] | null>(null);
  const [shippingOptionsFailed, setShippingOptionsFailed] = useState(false);
  const [shippingRetry, setShippingRetry] = useState(0);
  const [tradeOnly, setTradeOnly] = useState(initial?.tradeOnly ?? false);
  const [tiers, setTiers] = useState<TierDraft[]>(() => (initial?.quantityTiers ?? []).map((tier, key) => ({
    key, minimumQuantity: String(tier.minimumQuantity), unitPrice: tier.unitPrice,
  })));
  const nextTierKey = useRef(tiers.length);
  const [bundle, setBundle] = useState<BundleDraft[]>(() => (initial?.bundleComponents ?? []).map(component => ({
    variantId: component.variantId, quantity: String(component.quantity),
  })));
  const [targets, setTargets] = useState<PromotionTarget[]>(initial?.targets ?? []);
  const [localError, setLocalError] = useState<string | null>(null);

  const [brands, setBrands] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [products, setProducts] = useState<Option[]>([]);
  const [variants, setVariants] = useState<Option[]>([]);
  const [targetType, setTargetType] = useState<PromotionTargetType>('CATEGORY');
  const shippingKind = kind === 'FREE_SHIPPING';
  const bundleKind = kind === 'FIXED_BUNDLE_PRICE';
  const tieredKind = kind === 'TIERED_UNIT_PRICE';
  const pickerType = bundleKind ? 'VARIANT' : targetType;
  const [exclude, setExclude] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [skuProduct, setSkuProduct] = useState<Option | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    void listBrands(abort.signal).then((r) => setBrands(r.map((b) => ({ id: b.id, label: b.name })))).catch(() => undefined);
    void listCategories(abort.signal).then((r) => setCategories(r.map((c) => ({ id: c.id, label: c.name })))).catch(() => undefined);
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (!['PRODUCT', 'VARIANT'].includes(pickerType) || productQuery.trim().length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void listProducts({ search: productQuery.trim(), perPage: 20 }, abort.signal)
        .then((r) => setProducts(r.items.map((p) => ({ id: p.id, label: p.name }))))
        .catch(() => undefined);
    }, 300);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [productQuery, pickerType]);
  useEffect(() => {
    if (pickerType !== 'VARIANT' || !skuProduct) { setVariants([]); return; }
    const abort = new AbortController();
    void getProduct(skuProduct.id, abort.signal)
      .then((r) => setVariants(r.product.variants.map((v) => ({ id: v.id, label: `${v.sku}${v.title ? ` — ${v.title}` : ''}` }))))
      .catch(() => undefined);
    return () => abort.abort();
  }, [skuProduct, pickerType]);

  useEffect(() => {
    if (!shippingKind) return;
    const abort = new AbortController();
    void listPromotionShippingMethods(abort.signal)
      .then(items => { if (!abort.signal.aborted) { setShippingOptions(items); setShippingOptionsFailed(false); } })
      .catch(() => { if (!abort.signal.aborted) setShippingOptionsFailed(true); });
    return () => abort.abort();
  }, [shippingKind, shippingRetry]);

  const labels = new Map<string, string>();
  for (const o of [...brands, ...categories, ...products, ...variants]) labels.set(o.id, o.label);
  const options = pickerType === 'BRAND' ? brands : pickerType === 'CATEGORY' ? categories : pickerType === 'PRODUCT' ? products : variants;

  function addTarget(option: Option | null) {
    if (!option) return;
    if (bundleKind) {
      if (bundle.length < MAX_CONDITIONS && !bundle.some(item => item.variantId === option.id)) {
        setBundle([...bundle, { variantId: option.id, quantity: '', label: option.label }]);
      }
      return;
    }
    if (targets.some((t) => t.type === targetType && t.targetId === option.id && t.exclude === exclude)) return;
    setTargets([...targets, { type: targetType, targetId: option.id, exclude, label: option.label }]);
  }

  function prepare(callback: (input: PromotionInput) => void) {
    setLocalError(null);
    if (!name.trim()) { setLocalError('نام کمپین را وارد کنید.'); return; }
    let percentBp: number | null = null;
    if (kind === 'PERCENTAGE') {
      const p = Number(toLatinDigits(percent.trim()));
      if (!Number.isFinite(p) || p <= 0 || p > 100 || Math.round(p * 100) !== p * 100) { setLocalError('درصد تخفیف باید بین ۰٫۰۱ تا ۱۰۰ باشد.'); return; }
      percentBp = Math.round(p * 100);
    }
    if ((kind === 'FIXED_CART' || kind === 'FIXED_ITEM' || bundleKind) && !money(amount)) { setLocalError('مبلغ ریالی را وارد کنید.'); return; }
    if (tieredKind && (!tiers.length || tiers.some(tier => !intOrNull(tier.minimumQuantity) || !money(tier.unitPrice)))) {
      setLocalError('حداقل تعداد و قیمت واحد را برای هر پله وارد کنید.'); return;
    }
    if (bundleKind && (bundle.length < 2 || bundle.some(item => !intOrNull(item.quantity)))) {
      setLocalError('دست‌کم دو SKU و تعداد هرکدام را وارد کنید.'); return;
    }
    const minimumUnits = shippingKind ? intOrNull(shippingMinimum) : null;
    if (minimumUnits !== null && (!Number.isSafeInteger(minimumUnits) || minimumUnits < 1 || minimumUnits > MAX_SHIPPING_PROMOTION_QUANTITY)) {
      setLocalError('حداقل تعداد کالای مشمول باید یک عدد صحیح در محدودهٔ ظرفیت سبد باشد.'); return;
    }
    if (startsAt && endsAt && new Date(startsAt) >= new Date(endsAt)) { setLocalError('پایان کمپین باید بعد از شروع آن باشد.'); return; }
    callback({
      name: name.trim(), description: description.trim() || null, badgeText: badgeText.trim() || null, kind, mode,
      percentBp, amount: kind === 'FIXED_CART' || kind === 'FIXED_ITEM' || bundleKind ? money(amount) : null,
      tradeOnly,
      ...(shippingKind ? { shippingMinimumQuantity: minimumUnits, shippingMethodCode: shippingMethod || null, shippingGeography } : {}),
      quantityTiers: tieredKind ? tiers.map(tier => ({ minimumQuantity: intOrNull(tier.minimumQuantity)!, unitPrice: money(tier.unitPrice)! })) : [],
      bundleComponents: bundleKind ? bundle.map(item => ({ variantId: item.variantId, quantity: intOrNull(item.quantity)! })) : [],
      maxDiscount: money(maxDiscount), minOrder: money(minOrder), maxOrder: money(maxOrder),
      startsAt: fromLocalInput(startsAt), endsAt: fromLocalInput(endsAt),
      maxRedemptions: intOrNull(maxRedemptions), perCustomerLimit: intOrNull(perCustomer),
      firstPurchaseOnly, customerId: customerId.trim() || null, stackable, priority: intOrNull(priority) ?? 100,
      targets: (bundleKind ? [] : targets).map(({ type, targetId, exclude: ex }) => ({ type, targetId, exclude: ex })),
    });
  }

  return (
    <Box component="form" onSubmit={event => { event.preventDefault(); prepare(onSubmit); }} noValidate>
      <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0 }}>
        <Stack gap={2}>
          {(localError ?? error) && <Alert severity="error">{localError ?? error}</Alert>}
          <TextField label="نام کمپین" value={name} onChange={(e) => setName(e.target.value)} required inputProps={{ maxLength: 160 }} />
          <TextField label="توضیح داخلی" value={description} onChange={(e) => setDescription(e.target.value)} inputProps={{ maxLength: 500 }} />
          <TextField label="متن نشان در فروشگاه (اختیاری)" value={badgeText} onChange={(e) => setBadgeText(e.target.value)} inputProps={{ maxLength: 40 }} helperText="فقط برای کمپین‌های خودکار نمایش داده می‌شود؛ درصد واقعی از قانون کمپین محاسبه می‌شود." />
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField select fullWidth label="نوع استفاده" value={mode} disabled={Boolean(initial)} onChange={(e) => setMode(e.target.value as PromotionMode)}>
              {(Object.keys(MODE_LABELS) as PromotionMode[]).map((m) => <MenuItem key={m} value={m}>{MODE_LABELS[m]}</MenuItem>)}
            </TextField>
            <TextField select fullWidth label="نوع تخفیف" value={kind} onChange={(e) => setKind(e.target.value as PromotionKind)}>
              {(Object.keys(KIND_LABELS) as PromotionKind[]).map((k) => <MenuItem key={k} value={k}>{KIND_LABELS[k]}</MenuItem>)}
            </TextField>
          </Stack>
          {kind === 'PERCENTAGE' && <TextField label="درصد تخفیف" value={percent} onChange={(e) => setPercent(e.target.value)} inputProps={{ inputMode: 'decimal' }} required />}
          {shippingKind && <Stack gap={2}>
            <ShippingGeographyFields value={shippingGeography} onChange={setShippingGeography} />
            <TextField label="حداقل تعداد کالای مشمول" value={shippingMinimum}
              onChange={event => setShippingMinimum(event.target.value)} inputProps={{ inputMode: 'numeric' }}
              helperText="تعداد کالاهایی که با اهداف قانون منطبق‌اند جمع می‌شود. مقدار خالی یعنی بدون شرط تعداد." />
            <TextField select label="روش حمل مشمول" value={shippingMethod} onChange={event => setShippingMethod(event.target.value)}>
              <MenuItem value="">همهٔ روش‌های قابل انتخاب در تسویه</MenuItem>
              {shippingMethod && !shippingOptions?.some(option => option.code === shippingMethod) &&
                <MenuItem value={shippingMethod} disabled>{shippingMethod}</MenuItem>}
              {shippingOptions?.map(option => <MenuItem key={option.code} value={option.code} disabled={!option.isActive}>
                {option.title}{option.isActive ? '' : ' (غیرفعال)'}
              </MenuItem>)}
            </TextField>
            {shippingOptionsFailed ? <Alert severity="warning"
              action={<Button onClick={() => { setShippingOptionsFailed(false); setShippingRetry(retry => retry + 1); }}>تلاش دوباره</Button>}>
              دریافت روش‌های حمل انجام نشد.
            </Alert> : shippingOptions === null && <Typography variant="caption" role="status">دریافت روش‌های حمل…</Typography>}
          </Stack>}
          {bundleKind && <TextField label="قیمت هر بسته (ریال)" value={amount} onChange={e => setAmount(e.target.value)} inputProps={{ inputMode: 'numeric' }} required />}
          {tieredKind && <Stack gap={1}>
            <Typography variant="subtitle2">قیمت واحد بر اساس تعداد همان SKU</Typography>
            {tiers.map(tier => <Stack key={tier.key} direction={{ xs: 'column', sm: 'row' }} gap={1}>
              <TextField label="حداقل تعداد" value={tier.minimumQuantity} onChange={event => setTiers(tiers.map(item => item.key === tier.key ? { ...item, minimumQuantity: event.target.value } : item))} inputProps={{ inputMode: 'numeric' }} />
              <TextField label="قیمت واحد (ریال)" value={tier.unitPrice} onChange={event => setTiers(tiers.map(item => item.key === tier.key ? { ...item, unitPrice: event.target.value } : item))} inputProps={{ inputMode: 'numeric' }} />
              <Button color="error" onClick={() => setTiers(tiers.filter(item => item.key !== tier.key))}>حذف پله</Button>
            </Stack>)}
            <Button disabled={tiers.length >= MAX_CONDITIONS} onClick={() => {
              const key = nextTierKey.current++;
              setTiers([...tiers, { key, minimumQuantity: '', unitPrice: '' }]);
            }}>افزودن پله</Button>
          </Stack>}
          {(kind === 'FIXED_CART' || kind === 'FIXED_ITEM') && <TextField label="مبلغ تخفیف (ریال)" value={amount} onChange={(e) => setAmount(e.target.value)} inputProps={{ inputMode: 'numeric' }} required helperText="عدد صحیح ریالی." />}
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth label="سقف مبلغ تخفیف (ریال)" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} inputProps={{ inputMode: 'numeric' }} />
            <TextField fullWidth label="حداقل مبلغ سبد (ریال)" value={minOrder} onChange={(e) => setMinOrder(e.target.value)} inputProps={{ inputMode: 'numeric' }} />
            <TextField fullWidth label="حداکثر مبلغ سبد (ریال)" value={maxOrder} onChange={(e) => setMaxOrder(e.target.value)} inputProps={{ inputMode: 'numeric' }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth type="datetime-local" label="شروع" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} InputLabelProps={{ shrink: true }} helperText="خالی = بلافاصله. بر اساس ساعت سرور اعمال می‌شود." />
            <TextField fullWidth type="datetime-local" label="پایان" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} InputLabelProps={{ shrink: true }} helperText="خالی = بدون پایان." />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth label="سقف کل استفاده" value={maxRedemptions} onChange={(e) => setMaxRedemptions(e.target.value)} inputProps={{ inputMode: 'numeric' }} helperText="خالی = نامحدود" />
            <TextField fullWidth label="سقف استفاده برای هر مشتری" value={perCustomer} onChange={(e) => setPerCustomer(e.target.value)} inputProps={{ inputMode: 'numeric' }} />
            <TextField fullWidth label="اولویت (کمتر = زودتر)" value={priority} onChange={(e) => setPriority(e.target.value)} inputProps={{ inputMode: 'numeric' }} />
          </Stack>
          <TextField label="شناسهٔ مشتری مجاز (اختیاری)" value={customerId} onChange={(e) => setCustomerId(e.target.value)} helperText="فقط همین مشتری می‌تواند از کمپین استفاده کند." />
          <FormControlLabel control={<Switch checked={tradeOnly} onChange={(_, checked) => setTradeOnly(checked)} />} label="فقط برای همکاران تأییدشده" />
          <FormControlLabel control={<Switch checked={firstPurchaseOnly} onChange={(_, c) => setFirstPurchaseOnly(c)} />} label="فقط برای اولین خرید مشتری" />
          <FormControlLabel control={<Switch checked={stackable} onChange={(_, c) => setStackable(c)} />} label="قابل ترکیب با کمپین‌های ترکیب‌پذیر دیگر (در غیر این صورت انحصاری است و بهترین تخفیف اعمال می‌شود)" />

          <Box>
            <Typography variant="subtitle2" gutterBottom>{bundleKind ? 'اقلام لازم برای تشکیل هر بسته' : tieredKind ? 'کالا یا SKU مشمول قیمت پلکانی' : 'دامنهٔ شمول (خالی = کل فروشگاه)'}</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
              {!bundleKind && <TextField select size="small" label="نوع" value={targetType} onChange={(e) => { setTargetType(e.target.value as PromotionTargetType); setSkuProduct(null); }} sx={{ minWidth: 140 }}>
                {(Object.keys(TYPE_LABELS) as PromotionTargetType[]).map((t) => <MenuItem key={t} value={t}>{TYPE_LABELS[t]}</MenuItem>)}
              </TextField>}
              {!bundleKind && <TextField select size="small" label="حالت" value={exclude ? 'x' : 'i'} onChange={(e) => setExclude(e.target.value === 'x')} sx={{ minWidth: 140 }}>
                <MenuItem value="i">شامل</MenuItem><MenuItem value="x">مستثنی</MenuItem>
              </TextField>}
              {pickerType === 'VARIANT' && (
                <Autocomplete size="small" sx={{ minWidth: 220 }} options={products} value={skuProduct} getOptionLabel={(o) => o.label} isOptionEqualToValue={(a, b) => a.id === b.id}
                  onInputChange={(_, v) => setProductQuery(v)} onChange={(_, v) => setSkuProduct(v)} noOptionsText="کالا را جستجو کنید" renderInput={(p) => <TextField {...p} label="ابتدا کالا" />} />
              )}
              <Autocomplete size="small" sx={{ flex: 1, minWidth: 220 }} options={options} value={null} getOptionLabel={(o) => o.label} isOptionEqualToValue={(a, b) => a.id === b.id}
                onInputChange={(_, v) => { if (targetType === 'PRODUCT') setProductQuery(v); }} onChange={(_, v) => addTarget(v)} noOptionsText="موردی یافت نشد"
                renderInput={(p) => <TextField {...p} label={`افزودن ${TYPE_LABELS[pickerType]}`} />} />
            </Stack>
            <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mt: 1 }}>
              {bundleKind && bundle.map(item => <Stack key={item.variantId} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
                <Typography variant="body2">{item.label ?? labels.get(item.variantId) ?? item.variantId}</Typography>
                <TextField size="small" label="تعداد در هر بسته" value={item.quantity}
                  onChange={event => setBundle(bundle.map(component => component.variantId === item.variantId ? { ...component, quantity: event.target.value } : component))}
                  inputProps={{ inputMode: 'numeric' }} />
                <Button color="error" onClick={() => setBundle(bundle.filter(component => component.variantId !== item.variantId))}>حذف کالا</Button>
              </Stack>)}
              {!bundleKind && targets.map((t) => (
                <Chip key={`${t.type}:${t.targetId}:${t.exclude}`} color={t.exclude ? 'warning' : 'default'}
                  label={`${t.exclude ? 'مستثنی' : 'شامل'} ${TYPE_LABELS[t.type]}: ${t.label ?? labels.get(t.targetId) ?? t.targetId}`}
                  onDelete={() => setTargets(targets.filter((x) => x !== t))} />
              ))}
            </Stack>
          </Box>
        </Stack>
      </Box>
      <Stack direction="row" gap={1} sx={{ mt: 3 }}>
        <Button type="submit" variant="contained" disabled={busy}>{busy ? 'در حال ذخیره…' : initial ? 'ذخیرهٔ تغییرات' : 'ایجاد کمپین'}</Button>
        {onSimulate && <Button onClick={() => prepare(onSimulate)} disabled={busy}>شبیه‌سازی پیش‌نویس</Button>}
        <Button onClick={onCancel} disabled={busy}>انصراف</Button>
      </Stack>
    </Box>
  );
}
