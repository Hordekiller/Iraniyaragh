'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableRow, TextField, Typography } from '@mui/material';
import { ApiClientError } from '@/lib/api/client';
import { formatIrr } from '@/lib/dashboard/dashboard-format';
import { readShippingObservationReport, validateShippingObservationRange,
  type ShippingObservationRange, type ShippingObservationReport as Report } from '@/lib/reports/shipping-observation-report-api';

const countRows = [
  ['cohortOrderCount', 'سفارش‌های پرداخت‌شده و آماده/ارسال/تحویل‌شده'],
  ['unmeasuredOrders', 'بدون ثبت وزن‌کشی'],
  ['measuredWithoutCurrentAttestation', 'وزن‌کشی بدون گواهی مستند فعلی'],
  ['attestedOrders', 'دارای گواهی مستند'],
  ['latestObservedOrders', 'دارای مشاهده مالی تاریخی'],
  ['currentDocumentObservedOrders', 'مشاهده مرتبط با مستندات فعلی'],
  ['historicalOrSupersededObservedOrders', 'مشاهده تاریخی یا جایگزین‌شده'],
] as const;
const amountRows = [
  ['observedEstimatedShippingRial', 'برآورد حمل'],
  ['observedShippingDiscountRial', 'تخفیف حمل'],
  ['observedCustomerCollectedShippingRial', 'حمل دریافت‌شده از مشتری طبق مشاهده'],
  ['observedActualShippingCostRial', 'هزینه واقعی ثبت‌شده حمل (مستند)'],
  ['observedGrossVarianceRial', 'اختلاف هزینه واقعی و برآورد اولیه'],
  ['observedMerchantFundingBeforeSettlementRial', 'سهم فروشگاه پیش از تسویه'],
  ['observedCustomerCollectedOverActualCostRial', 'مازاد دریافتی بر هزینه واقعی (نه مجوز استرداد)'],
] as const;
const faCount = new Intl.NumberFormat('fa-IR');
const defaultRange = (now: string): ShippingObservationRange => {
  const midnight = Date.parse(now.slice(0, 10) + 'T00:00:00.000Z');
  return { from: new Date(midnight - 29 * 86400000).toISOString().slice(0, 10),
    toExclusive: new Date(midnight + 86400000).toISOString().slice(0, 10) };
};
function errorMessage(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.statusCode === 404 || error.statusCode === 503) return 'سرویس مشاهده مالی حمل هنوز فعال یا در دسترس نیست؛ داده‌ای نمایش داده نمی‌شود.';
    if (error.statusCode === 401 || error.statusCode === 403) return 'مجوز مشاهده مالی و تأیید امنیتی تازه لازم است؛ لطفاً پس از تأیید دوباره تلاش کنید.';
  }
  return 'دریافت گزارش مستند ناموفق بود؛ داده تأیید نشده یا ناقص نمایش داده نمی‌شود.';
}

/** Render only after the containing authenticated page establishes its exact
 * permissions. Reports remain inaccessible while the backend policy is off.
 * There is no automatic request, settlement action or use of unrelated report
 * filters. Abort stale requests on editing range or session unmount. */
export function ShippingObservationReport({ now }: Readonly<{ now: string }>) {
  const [range, setRange] = useState(() => defaultRange(now));
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function edit(field: keyof ShippingObservationRange, value: string) {
    controller.current?.abort();
    controller.current = null;
    setRange(old => ({ ...old, [field]: value }));
    setReport(null); setBusy(false); setError('');
  }

  async function load() {
    if (controller.current) return;
    setReport(null); setError('');
    let selected: ShippingObservationRange;
    try { selected = validateShippingObservationRange(range); }
    catch { setError('تاریخ‌ها و بازه یک تا ۳۱ روزه معتبر لازم است.'); return; }
    const active = new AbortController(); controller.current = active;
    setBusy(true);
    try {
      const result = await readShippingObservationReport(selected, active.signal);
      if (!active.signal.aborted) setReport(result);
    } catch (failure) {
      if (!active.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (controller.current === active) { controller.current = null; setBusy(false); }
    }
  }

  return <Paper component="section" sx={{ p: 2 }}><Stack spacing={2}>
    <Typography variant="h6">گزارش مستند هزینه حمل</Typography>
    <Alert severity="warning">این گزارش صرفاً آخرین مشاهده مالی تاریخی هر سفارش را جمع می‌کند؛ تأیید شرکت حمل یا مجوز دریافت وجه، استرداد، تسویه و تغییر فاکتور نیست. فیلترهای سایر گزارش‌ها در این بخش اعمال نمی‌شوند.</Alert>
    <Stack component="form" direction={{ xs: 'column', md: 'row' }} spacing={2} onSubmit={event => { event.preventDefault(); void load(); }}>
      <TextField label="از تاریخ ایجاد سفارش (میلادی UTC)" type="date" value={range.from} onChange={e => edit('from', e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <TextField label="تا پیش از تاریخ (میلادی UTC)" type="date" value={range.toExclusive} onChange={e => edit('toExclusive', e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <Button variant="contained" type="submit" disabled={busy}>مشاهده گزارش مستند حمل</Button>
    </Stack>
    {busy && <Typography role="status">در حال دریافت گزارش مستند…</Typography>}
    {error && <Alert severity="error">{error}</Alert>}
    {report && <>
      <Typography>محیط درگاه: {report.gatewayEnvironment === 'live' ? 'واقعی' : 'آزمایشی (sandbox)'} · بازه UTC براساس زمان ایجاد سفارش</Typography>
      <TableContainer><Table size="small" aria-label="پوشش مستندات حمل"><TableBody>
        {countRows.map(([key, label]) => <TableRow key={key}><TableCell component="th" scope="row">{label}</TableCell>
          <TableCell>{faCount.format(BigInt(report.counts[key]))}</TableCell></TableRow>)}
      </TableBody></Table></TableContainer>
      {report.counts.latestObservedOrders === '0' ? <Alert severity="info">هیچ مشاهده مالی در این بازه ثبت نشده است؛ مبلغ واقعی نامشخص است، نه صفر.</Alert>
        : <TableContainer><Table size="small" aria-label="مبالغ مشاهده مالی تاریخی (ریال)"><TableBody>
          {amountRows.map(([key, label]) => <TableRow key={key}><TableCell component="th" scope="row">{label}</TableCell>
            <TableCell>{formatIrr(report.counts[key])}</TableCell></TableRow>)}
        </TableBody></Table></TableContainer>}
    </>}
  </Stack></Paper>;
}
