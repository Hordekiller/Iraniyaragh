'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import type { FulfillmentPickListResponse } from '@iranyaragh/contracts';
import type { AdminOrderDetail } from '@/lib/orders/orders-types';
import { ApiClientError } from '@/lib/api/client';
import { formatRial } from '@/lib/orders/orders-labels';
import { shippingMeasurementsApi, type MeasurementDetail, type MeasurementInput, type MeasurementSummary } from '@/lib/shipments/shipping-measurements-api';
import { emptyMeasurement, measurementInput, type ExpenseDraft, type MeasurementDraft } from './measurement-input';

export function measurementEligible(order: AdminOrderDetail, picks: FulfillmentPickListResponse['data'] | null) {
  const status = order.fulfillment?.status;
  return order.status === 'PAID' && order.payments.some(p => p.status === 'PAID') &&
    !!picks && picks.fulfillment.status === status && picks.items.length > 0 &&
    !order.truncation.items && picks.items.length === order.items.length &&
    picks.items.every(i => i.pick?.quantity === i.quantity) &&
    (order.shipment ? (status === 'SHIPPED' || status === 'DELIVERED') : status === 'READY_TO_SHIP');
}
const fields = [
  ['goodsWeightGrams', 'وزن کالا (گرم)'], ['packagingWeightGrams', 'وزن بسته‌بندی (گرم)'], ['grossWeightGrams', 'وزن کل (گرم)'],
  ['outerLengthMm', 'طول بیرونی (میلی‌متر)'], ['outerWidthMm', 'عرض بیرونی (میلی‌متر)'], ['outerHeightMm', 'ارتفاع بیرونی (میلی‌متر)'],
] as const;
const timestamp = (value: string) => new Date(value).toLocaleString('fa-IR');
const costLabel = (value: string | null) => value === null ? 'نامشخص' : formatRial(value);

function ExpenseFields({ title, value, set, disabled }: { title: string; value: ExpenseDraft; set: (draft: ExpenseDraft) => void; disabled: boolean }) {
  return <Stack spacing={1}>
    <FormControlLabel label={`مبلغ مستند ${title} مشخص است`} control={<Checkbox disabled={disabled} checked={value.known} onChange={(e) => set({ ...value, known: e.target.checked })} />} />
    {value.known && <>
      <TextField disabled={disabled} label={`مبلغ ${title} (ریال)`} value={value.amount} onChange={e => set({ ...value, amount: e.target.value })} inputProps={{ inputMode: 'numeric', dir: 'ltr', maxLength: 19 }} helperText="صفر فقط با مرجع مستند وارد شود." />
      <TextField disabled={disabled} label={`مرجع ${title}`} value={value.reference} onChange={e => set({ ...value, reference: e.target.value })} inputProps={{ maxLength: 160 }} />
      <TextField disabled={disabled} label={`زمان ثبت ${title}`} value={value.at} onChange={e => set({ ...value, at: e.target.value })} type="datetime-local" InputLabelProps={{ shrink: true }} />
    </>}
  </Stack>;
}
export function ShippingMeasurementsPanel({ order, picks, canManage }: { order: AdminOrderDetail; picks: FulfillmentPickListResponse['data'] | null; canManage: boolean }) {
  const [rows, setRows] = useState<MeasurementSummary[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [detail, setDetail] = useState<MeasurementDetail | null>(null);
  const [draft, setDraft] = useState(emptyMeasurement);
  const [pending, setPending] = useState<{ input: MeasurementInput; key: string } | null>(null);
  const [success, setSuccess] = useState('');
  const lifetime = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const manageRef = useRef(canManage);
  manageRef.current = canManage;
  const eligible = measurementEligible(order, picks);
  // Private detail is never fetched by list readers, even if a stale button handler fires.
  useEffect(() => { if (!canManage) setDetail(null); }, [canManage]);
  async function load(before: number | null, controller: AbortController) {
    const list = await shippingMeasurementsApi.list(order.id, before, controller.signal);
    if (controller.signal.aborted) return;
    setRows(old => before === null ? list.items : [...(old ?? []), ...list.items]);
    setNext(list.nextBeforeRevision);
  }
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setRows(null);
    lock.current = true;
    setBusy(true);
    void shippingMeasurementsApi.list(order.id, null, controller.signal).then(result => {
      if (!controller.signal.aborted) { setRows(result.items); setNext(result.nextBeforeRevision); }
    }).catch(() => { if (!controller.signal.aborted) setError('دریافت تاریخچه وزن‌کشی ناموفق بود.'); })
      .finally(() => { if (!controller.signal.aborted) { lock.current = false; setBusy(false); } });
    return () => controller.abort();
  }, [order.id]);
  async function action(run: (controller: AbortController) => Promise<void>) {
    const controller = lifetime.current;
    if (!controller || lock.current) return;
    lock.current = true;
    setBusy(true); setError('');
    try { await run(controller); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'عملیات ناموفق بود.'); }
    finally { lock.current = false; if (!controller.signal.aborted) setBusy(false); }
  }
  function submit() {
    if (!canManage || lock.current || (!pending && (!eligible || !picks || rows === null))) return;
    let command = pending;
    if (!command) {
      try {
        command = { input: measurementInput(draft, { expectedRevision: rows?.[0]?.revision ?? null, fulfillmentId: picks!.fulfillment.id, shipmentId: order.shipment?.id ?? null }, order.shipment?.carrier ?? null), key: crypto.randomUUID() };
      } catch (e) { setError((e as Error).message); return; }
      setPending(command);
    }
    const exact = command;
    void action(async controller => {
      try {
        const saved = await shippingMeasurementsApi.record(order.id, exact.input, exact.key);
        if (controller.signal.aborted) return;
        setPending(null); setDraft(emptyMeasurement()); setDetail(null);
        setSuccess(`نسخه ${saved.revision} ثبت شد؛ تأیید خارجی نشده است.`);
      } catch (e) {
        if (controller.signal.aborted) return;
        // A definitive invalid payload or conflict cannot be recovered with edits under the same key.
        if (e instanceof ApiClientError && [400, 409].includes(e.statusCode)) {
          setPending(null); setRows(null); setNext(null);
          await load(null, controller);
        }
        throw e;
      }
      setRows(null); setNext(null);
      await load(null, controller);
    });
  }
  function change<K extends keyof MeasurementDraft>(key: K, value: MeasurementDraft[K]) { setDraft(old => ({ ...old, [key]: value })); }
  return <Card><CardContent><Stack spacing={2}>
    <Typography variant="h6">وزن‌کشی و مستندات هزینه حمل</Typography>
    <Alert severity="info">فقط ثبت اپراتور؛ تأیید خارجی نشده است. ثبت این اطلاعات مبلغ سفارش یا فاکتور را تغییر نمی‌دهد و به معنی دریافت یا استرداد وجه نیست. فقط یک بسته پشتیبانی می‌شود.</Alert>
    {error && <Alert severity="error">{error}</Alert>}
    {success && <Alert severity="success">{success}</Alert>}
    <Button disabled={busy || !!pending} onClick={() => void action(async controller => { setDetail(null); await load(null, controller); })}>به‌روزرسانی تاریخچه</Button>
    <Typography>آخرین نسخه: {rows === null ? 'نامشخص' : rows[0]?.revision ?? 'بدون ثبت'}</Typography>
    {rows?.map(row => <Box key={row.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: 2, overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">نسخه {row.revision} · ثبت اپراتور، بدون تأیید خارجی</Typography>
      <Typography>زمان اندازه‌گیری: {timestamp(row.measuredAt)} · زمان ثبت: {timestamp(row.createdAt)}</Typography>
      <Typography>وزن کالا: {row.goodsWeightGrams} · بسته‌بندی: {row.packagingWeightGrams} · کل: {row.grossWeightGrams} گرم</Typography>
      <Typography>ابعاد بیرونی: {row.outerLengthMm} × {row.outerWidthMm} × {row.outerHeightMm} میلی‌متر · یک بسته</Typography>
      <Typography>هزینه حامل: {costLabel(row.carrierCostRial)} · هزینه بسته‌بندی: {costLabel(row.packagingCostRial)}</Typography>
      {canManage && <Button disabled={busy || !!pending} onClick={() => void action(async controller => {
        setDetail(null); const value = await shippingMeasurementsApi.detail(order.id, row.revision, controller.signal);
        if (!controller.signal.aborted && manageRef.current) setDetail(value);
      })}>جزئیات خصوصی نسخه {row.revision}</Button>}
    </Box>)}
    {next !== null && <Button disabled={busy || !!pending} onClick={() => void action(controller => load(next, controller))}>نسخه‌های قدیمی‌تر</Button>}
    {canManage && detail && <Box sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">جزئیات خصوصی نسخه {detail.revision}</Typography>
      <Typography>حامل: {detail.carrier ?? 'نامشخص'}</Typography>
      <Typography>مرجع وزن‌کشی: {detail.weighingReference}</Typography>
      <Typography>مرجع هزینه حامل: {detail.carrierCostReference ?? 'نامشخص'}{detail.carrierCostRecordedAt ? ` · ${timestamp(detail.carrierCostRecordedAt)}` : ''}</Typography>
      <Typography>مرجع بسته‌بندی: {detail.packagingCostReference ?? 'نامشخص'}{detail.packagingCostRecordedAt ? ` · ${timestamp(detail.packagingCostRecordedAt)}` : ''}</Typography>
      <Typography>علت ثبت: {detail.reason} · ثبت‌کننده: {detail.actorId}</Typography>
      <Button onClick={() => setDetail(null)}>بستن جزئیات</Button>
    </Box>}
    {canManage && (eligible || pending) && rows !== null ? <>
      <Typography fontWeight="bold">ثبت نسخه جدید (سوابق قبلی تغییر نمی‌کنند)</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
        {fields.map(([key, title]) => <TextField key={key} disabled={busy || !!pending} label={title} value={draft[key]} onChange={e => change(key, e.target.value)} inputProps={{ inputMode: 'numeric', dir: 'ltr' }} />)}
        <TextField disabled={busy || !!pending} label="زمان وزن‌کشی" type="datetime-local" InputLabelProps={{ shrink: true }} value={draft.measuredAt} onChange={e => change('measuredAt', e.target.value)} />
        <TextField disabled={busy || !!pending} label="مرجع وزن‌کشی" value={draft.weighingReference} onChange={e => change('weighingReference', e.target.value)} inputProps={{ maxLength: 160 }} />
        <TextField disabled={busy || !!pending || !!order.shipment} label="حامل (در صورت مشخص بودن)" value={order.shipment?.carrier ?? draft.carrier} onChange={e => change('carrier', e.target.value)} inputProps={{ maxLength: 80 }} />
        <TextField disabled={busy || !!pending} label="علت ثبت یا اصلاح" value={draft.reason} onChange={e => change('reason', e.target.value)} inputProps={{ maxLength: 500 }} />
        <ExpenseFields title="حامل" value={draft.carrierCost} set={v => change('carrierCost', v)} disabled={busy || !!pending} />
        <ExpenseFields title="بسته‌بندی" value={draft.packagingCost} set={v => change('packagingCost', v)} disabled={busy || !!pending} />
      </Box>
      {pending && <Alert severity="warning">برای مشخص شدن نتیجه، همان درخواست را بدون تغییر دوباره ارسال کنید. برای عملیات حساس تأیید تازهٔ دومرحله‌ای لازم است.</Alert>}
      <Button disabled={busy} variant="contained" onClick={submit}>{pending ? 'تلاش مجدد همان ثبت' : 'ثبت نسخه وزن‌کشی'}</Button>
    </> : canManage && <Typography color="text.secondary">ثبت نیازمند سفارش پرداخت‌شده، آماده‌سازی کامل، برداشت صحیح و وضعیت مجاز مرسوله است. تأیید نهایی شرایط با سرور است.</Typography>}
  </Stack></CardContent></Card>;
}
