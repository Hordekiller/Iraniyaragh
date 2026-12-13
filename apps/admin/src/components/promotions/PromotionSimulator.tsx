'use client';

import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import type { DeliveryGeography, PromotionShippingMethodOption, PromotionSimulationInput, PromotionSimulationRejection, PromotionSimulationResponse } from '@iranyaragh/contracts';
import { listPromotionShippingMethods, simulatePromotion } from '@/lib/promotions/promotions-api';
import { readDeliveryGeography } from '@/lib/settings/delivery-geography-api';
import { formatIrr, KIND_LABELS, toLatinDigits } from '@/lib/promotions/promotion-labels';

const reasons: Record<PromotionSimulationRejection, string> = {
  CUSTOMER: 'مختص مشتری دیگری است',
  TRADE: 'به حساب همکاری فعال نیاز دارد',
  FIRST_PURCHASE: 'فقط برای اولین خرید است',
  USAGE_LIMIT: 'سقف استفاده تکمیل شده است',
  NOT_STARTED: 'هنوز شروع نشده است',
  EXPIRED: 'به پایان رسیده است',
  MIN_ORDER: 'مبلغ سبد به حداقل نرسیده است',
  MAX_ORDER: 'مبلغ سبد از سقف عبور کرده است',
  DESTINATION: 'مقصد مشمول نیست یا مرجع آن نیاز به بازبینی دارد',
  SHIPPING_METHOD: 'روش حمل مشمول انتخاب نشده است',
  SHIPPING_QUANTITY: 'تعداد کالای مشمول به حداقل نرسیده است',
  NOT_APPLICABLE: 'روی اقلام و مبالغ این سناریو تخفیف مؤثر ندارد',
  COMBINATION: 'ترکیب دارای اولویت یا تخفیف مؤثر بیشتر انتخاب شد',
  COUPON_REQUIRED: 'برای پیش‌نویس کوپنی، کد معتبر همان کمپین را وارد کنید',
};

export function PromotionSimulator({ draft }: { draft?: PromotionSimulationInput['draft'] }) {
  const [raw, setRaw] = useState('');
  const [account, setAccount] = useState<'retail' | 'trade' | 'customer'>('retail');
  const [first, setFirst] = useState('yes');
  const [customerId, setCustomerId] = useState('');
  const [coupon, setCoupon] = useState('');
  const [methodCode, setMethodCode] = useState('');
  const [provinceId, setProvinceId] = useState('');
  const [cityId, setCityId] = useState('');
  const [methods, setMethods] = useState<PromotionShippingMethodOption[]>([]);
  const [geography, setGeography] = useState<DeliveryGeography | null>(null);
  const [setupError, setSetupError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PromotionSimulationResponse['data'] | null>(null);
  const province = geography?.provinces.find(p => p.id === provinceId);
  const cities = province?.cities ?? [];

  useEffect(() => {
    const abort = new AbortController();
    setSetupError(false);
    void listPromotionShippingMethods(abort.signal).then(setMethods).catch(() => {
      if (!abort.signal.aborted) setSetupError(true);
    });
    void readDeliveryGeography(abort.signal).then(setGeography).catch(() => {
      if (!abort.signal.aborted) setSetupError(true);
    });
    return () => abort.abort();
  }, [retry]);

  async function calculate(event: React.FormEvent) {
    event.preventDefault();
    setResult(null);
    setError('');
    const requested = raw.trim().split(/\r?\n/u).filter(line => line.trim()).map(line => {
      const match = /^(.+?)[\t,، ]+([0-9۰-۹٠-٩]+)$/u.exec(line.trim());
      return match ? { sku: match[1]!.trim(), quantity: Number(toLatinDigits(match[2]!)) } : null;
    });
    if (!requested.length || requested.some(line => !line || !line.sku || line.quantity < 1)) {
      setError('کد SKU و تعداد را در هر خط با یک فاصله وارد کنید.');
      return;
    }
    if (provinceId && !cityId) {
      setError('برای آزمایش مقصد، شهر را هم انتخاب کنید.');
      return;
    }
    if (account === 'customer' && !customerId.trim()) {
      setError('شناسه مشتری را وارد کنید.');
      return;
    }
    setBusy(true);
    try {
      setResult(await simulatePromotion({
        lines: requested.filter(line => line !== null),
        customer: account === 'customer' ? { id: customerId.trim() } : { trade: account === 'trade', firstPurchase: first === 'yes' },
        ...(methodCode ? { shippingMethodCode: methodCode } : {}),
        ...(coupon.trim() ? { couponCode: coupon.trim() } : {}),
        ...(geography && provinceId && cityId ? { destination: { version: geography.version, provinceId, cityId } } : {}),
        ...(draft ? { draft } : {}),
      }));
    } catch {
      setError('محاسبه انجام نشد. SKUها، دسترسی مشتری، مقصد، روش حمل و مقادیر قانون را بررسی کنید.');
    } finally {
      setBusy(false);
    }
  }

  return <Stack gap={2} sx={{ py: 1 }}>
    <Typography variant="body2">
      {draft ? 'اثر همین پیش‌نویس را در کنار قواعد فعال بررسی کنید.' : 'قواعد فعال را روی یک سناریوی خرید بررسی کنید.'}
      {' '}این محاسبه موجودی، سفارش یا مصرف کوپن را تغییر نمی‌دهد.
    </Typography>
    {setupError && <Alert severity="warning" action={<Button onClick={() => setRetry(n => n + 1)}>تلاش مجدد</Button>}>دریافت روش‌های حمل یا مرجع مقصد کامل نشد.</Alert>}
    <Stack component="form" onSubmit={event => void calculate(event)} gap={2}>
      <Box component="fieldset" disabled={busy} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        <Stack gap={2}>
          <TextField label="اقلام سناریو (SKU و تعداد)" multiline minRows={3} value={raw} onChange={event => setRaw(event.target.value)}
            helperText="در هر خط کد SKU و تعداد را با فاصله جدا کنید." />
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth select label="نوع مشتری" value={account} onChange={event => {
              const value = event.target.value;
              if (value === 'retail' || value === 'trade' || value === 'customer') setAccount(value);
            }}>
              <MenuItem value="retail">مشتری عادی آزمایشی</MenuItem>
              <MenuItem value="trade">همکار تأییدشده آزمایشی</MenuItem>
              <MenuItem value="customer">مشتری ثبت‌شده</MenuItem>
            </TextField>
            {account === 'customer'
              ? <TextField fullWidth label="شناسه مشتری" value={customerId} onChange={event => setCustomerId(event.target.value)} />
              : <TextField fullWidth select label="سابقه خرید" value={first} onChange={event => setFirst(event.target.value)}>
                  <MenuItem value="yes">اولین خرید</MenuItem><MenuItem value="no">دارای خرید قبلی</MenuItem>
                </TextField>}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth select label="استان مقصد" value={provinceId} onChange={event => { setProvinceId(event.target.value); setCityId(''); }}>
              <MenuItem value="">بدون مقصد</MenuItem>
              {geography?.provinces.map(item => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>)}
            </TextField>
            <Autocomplete fullWidth disabled={!province} options={cities} value={cities.find(city => city.id === cityId) ?? null}
              getOptionKey={city => city.id} isOptionEqualToValue={(a, b) => a.id === b.id}
              getOptionLabel={city => city.county ? `${city.name} — ${city.county}` : city.name}
              onChange={(_, city) => setCityId(city?.id ?? '')} renderInput={props => <TextField {...props} label="شهر مقصد" />} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField fullWidth select label="روش حمل" value={methodCode} onChange={event => setMethodCode(event.target.value)}>
              <MenuItem value="">بدون محاسبه حمل</MenuItem>
              {methods.filter(method => method.isActive).map(method => <MenuItem key={method.code} value={method.code}>{method.title}</MenuItem>)}
            </TextField>
            <TextField fullWidth label="کد تخفیف" value={coupon} onChange={event => setCoupon(event.target.value)} />
          </Stack>
          <Button type="submit" variant="contained" sx={{ alignSelf: 'start' }}>{busy ? 'در حال محاسبه…' : 'محاسبه سناریو'}</Button>
        </Stack>
      </Box>
    </Stack>
    {error && <Alert severity="error">{error}</Alert>}
    {result && <SimulationResult result={result} />}
  </Stack>;
}

function SimulationResult({ result }: { result: PromotionSimulationResponse['data'] }) {
  const totals = [
    ['جمع کالاها', result.subtotal], ['تخفیف اقلام', result.itemDiscount],
    ...(result.tradeItemDiscount.amount !== '0' ? [['سهم همکاری از تخفیف اقلام', result.tradeItemDiscount] as const] : []),
    ['هزینهٔ حمل', result.shipping], ['تخفیف حمل', result.shippingDiscount], ['مبلغ نهایی', result.payable],
  ] as const;
  return <Stack gap={2} aria-live="polite">
    <Stack direction="row" gap={2} flexWrap="wrap">
      {totals.map(([label, amount]) => <Paper variant="outlined" sx={{ p: 1.5 }} key={label}>
        <Typography variant="caption" component="div">{label}</Typography>
        <Typography variant="subtitle2">{formatIrr(amount.amount)}</Typography>
      </Paper>)}
    </Stack>
    {result.couponError && <Alert severity="warning">{result.couponError.message}</Alert>}
    {result.lines.some(line => line.available < line.quantity) && <Alert severity="warning">موجودی بعضی اقلام برای تعداد آزمایشی کافی نیست.</Alert>}
    <TableContainer component={Paper} variant="outlined">
      <Table size="small" aria-label="قیمت اقلام آزمایشی">
        <TableHead><TableRow>{['SKU', 'تعداد / موجودی', 'قیمت واحد اولیه', 'تخفیف', 'قیمت واحد نهایی', 'جمع نهایی ردیف'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
        <TableBody>{result.lines.map(line => <TableRow key={line.sku}>
          <TableCell component="th" scope="row">{line.sku}</TableCell><TableCell>{line.quantity} / {line.available}</TableCell>
          <TableCell>{formatIrr(line.unitPrice.amount)}</TableCell><TableCell>{formatIrr(line.discount.amount)}</TableCell>
          <TableCell>{line.netUnitPrice ? formatIrr(line.netUnitPrice.amount) : 'طبق مبلغ ردیف'}</TableCell>
          <TableCell>{formatIrr(line.payable.amount)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </TableContainer>
    {result.applied.length > 0 && <Stack gap={0.5}>
      <Typography variant="subtitle1">قواعد اعمال‌شده</Typography>
      {result.applied.map(rule => <Typography variant="body2" key={rule.promotionId}>
        {rule.name}، {KIND_LABELS[rule.kind]}، {formatIrr(rule.kind === 'FREE_SHIPPING' ? rule.shippingDiscount.amount : rule.discount.amount)}
      </Typography>)}
    </Stack>}
    {result.rejected.length > 0 && <Stack gap={0.5}>
      <Typography variant="subtitle1">قواعد اعمال‌نشده</Typography>
      {result.rejected.map(rule => <Typography variant="body2" key={rule.promotionId}>{rule.name}، {reasons[rule.reason]}</Typography>)}
    </Stack>}
  </Stack>;
}
