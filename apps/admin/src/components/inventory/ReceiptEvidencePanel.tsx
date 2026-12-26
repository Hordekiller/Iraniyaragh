'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { ReceiptEvidencePage, ReceiptEvidencePageRequest, ReceiptEvidenceReason, InventoryMovementType } from '@iranyaragh/contracts';
import { listReceiptEvidence } from '@/lib/inventory/receipt-evidence-api';

const num = new Intl.NumberFormat('fa-IR');
const date = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const reasons: Record<ReceiptEvidenceReason, string> = {
  NON_PURCHASE_RECEIPT: 'گردش خارج از رسید خرید؛ سیاست انتساب لازم است',
  MISSING_RECEIPT_LINE: 'سند متصل به رسید یافت نشد',
  INCONSISTENT_RECEIPT: 'اطلاعات رسید با گردش سازگار نیست',
  INVALID_COST: 'بهای ثبت‌شده معتبر یا قابل بازنمایی نیست',
};
const movements: Record<InventoryMovementType, string> = {
  RECEIPT: 'رسید', SALE: 'فروش', RETURN_IN: 'مرجوعی ورودی', RETURN_OUT: 'مرجوعی خروجی',
  TRANSFER_IN: 'انتقال ورودی', TRANSFER_OUT: 'انتقال خروجی', ADJUSTMENT_IN: 'تعدیل افزایشی',
  ADJUSTMENT_OUT: 'تعدیل کاهشی', STOCKTAKE: 'انبارگردانی', RESERVATION: 'رزرو', RELEASE: 'آزادسازی',
};
const costReasons: Record<import('@iranyaragh/contracts').CostBlocker, string> = {
  LOCATION_REQUIRED: 'برای بررسی زنجیره گردش، مکان را انتخاب کنید.',
  METHOD_REQUIRED: 'روش بهای موجودی ثبت نشده است.',
  BALANCE_REQUIRED: 'مانده ثبت‌شده برای این مکان موجود نیست.',
  HISTORY_LIMIT: 'بیش از هزار گردش وجود دارد و بررسی کامل انجام نشد.',
  OPENING_REQUIRED: 'سند مانده آغازین لازم است.',
  ORDER_AMBIGUOUS: 'ترتیب گردش‌های هم‌زمان باید تأیید شود.',
  QUANTITY_MISMATCH: 'تعداد گردش‌ها با مانده‌ها سازگار نیست.',
  RECEIPT_REQUIRED: 'سند بهای یک یا چند رسید ناقص است.',
  SALE_COST_REQUIRED: 'انتساب بهای خروج به فروش لازم است.',
  ATTRIBUTION_REQUIRED: 'انتساب بهای انتقال، تعدیل یا بازگشت باید تعیین شود.',
  POSTING_CONTROLS_REQUIRED: 'ثبت قطعی بها به تأیید سوابق و کنترل‌های حسابداری نیاز دارد.',
};
const pageSize = 50;
const MAX_OFFSET = 50_000;
type Scope = { warehouseId: string; variantId: string; locationId: string };

export function ReceiptEvidencePanel({ initialScope }: { initialScope: Scope }) {
  const [scope, setScope] = useState(initialScope);
  const [from, setFrom] = useState('');
  const [toExclusive, setToExclusive] = useState('');
  const [query, setQuery] = useState<ReceiptEvidencePageRequest | null>(null);
  const [page, setPage] = useState<ReceiptEvidencePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    setPage(null); setLoading(true); setError(null);
    listReceiptEvidence(query, controller.signal).then(result => {
      if (!controller.signal.aborted) setPage(result);
    }).catch(() => {
      if (!controller.signal.aborted) setError('خواندن شواهد بهای خرید ناموفق بود.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [query]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const start = new Date(from + 'T00:00:00.000Z');
    const end = new Date(toExclusive + 'T00:00:00.000Z');
    const range = end.getTime() - start.getTime();
    if (!scope.warehouseId.trim() || !scope.variantId.trim() || !Number.isFinite(range) ||
      range <= 0 || range > 31 * 24 * 60 * 60 * 1000) {
      setQuery(null); setPage(null); setLoading(false); setError('شناسه انبار و SKU و بازه معتبر حداکثر ۳۱ روز را وارد کنید.');
      return;
    }
    setPage(null);
    setQuery({ warehouseId: scope.warehouseId.trim(), variantId: scope.variantId.trim(),
      locationId: scope.locationId.trim() || undefined, from: start.toISOString(), toExclusive: end.toISOString(),
      limit: pageSize, offset: 0 });
  };
  const move = (offset: number) => { if (query) { setPage(null); setQuery({ ...query, offset }); } };

  return <Paper variant="outlined" sx={{ mt: 4, p: 2 }}>
    <Typography variant="h5" fontWeight={700}>شواهد بهای خرید (فقط خواندنی)</Typography>
    <Alert severity="info" sx={{ my: 2 }}>
      ارزش‌گذاری مالی غیرفعال است. این بخش فقط وجود سند بهای ثبت‌شده برای گردش را بررسی می‌کند؛ قیمت، ارزش موجودی یا سود را نشان نمی‌دهد.
      شمارش فقط مربوط به صفحه حاضر است؛ صفحات در زمان متفاوت خوانده می‌شوند.
    </Alert>
    <Box component="form" aria-label="فیلتر شواهد بهای خرید" onSubmit={submit}>
      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={1.5}>
        <TextField required size="small" label="کد انبار گزارش" value={scope.warehouseId} onChange={event => setScope({ ...scope, warehouseId: event.target.value })} inputProps={{ dir: 'ltr', maxLength: 128 }} />
        <TextField required size="small" label="کد SKU گزارش" value={scope.variantId} onChange={event => setScope({ ...scope, variantId: event.target.value })} inputProps={{ dir: 'ltr', maxLength: 128 }} />
        <TextField size="small" label="کد مکان گزارش (اختیاری)" value={scope.locationId} onChange={event => setScope({ ...scope, locationId: event.target.value })} inputProps={{ dir: 'ltr', maxLength: 128 }} />
        <TextField required size="small" label="شروع (UTC)" type="date" value={from} onChange={event => setFrom(event.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField required size="small" label="پایان، بدون احتساب این روز (UTC)" type="date" value={toExclusive} onChange={event => setToExclusive(event.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Button type="submit" variant="outlined" disabled={loading}>بررسی شواهد</Button>
      </Stack>
    </Box>
    {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
    {loading ? <Typography role="status" sx={{ mt: 2 }}>در حال خواندن شواهد…</Typography> : null}
    {query && page ? <>
      {page.currentCostBlockers && <Alert severity="info" sx={{ mt: 2 }}>
        موانع قیمت‌گذاری موجودی فعلی (مستقل از بازه گزارش)
        <ul>{page.currentCostBlockers.map(code => <li key={code}>{costReasons[code]}</li>)}</ul>
      </Alert>}
      <Typography sx={{ mt: 2 }}>سند ثبت‌شده در این صفحه: {num.format(page.recordedPageCount)} | نیازمند شواهد: {num.format(page.evidenceRequiredPageCount)}</Typography>
      {page.items.length === 0 ? <Alert severity="info" sx={{ mt: 2 }}>در این محدوده و صفحه گردشی یافت نشد؛ این نتیجه به معنای کامل بودن بهای موجودی نیست.</Alert> : <Box sx={{ overflowX: 'auto', mt: 2 }}>
        <Table size="small" aria-label="شواهد بهای خرید">
          <TableHead><TableRow><TableCell>شناسه گردش</TableCell><TableCell>نوع</TableCell><TableCell>زمان (UTC)</TableCell><TableCell>وضعیت سند</TableCell></TableRow></TableHead>
          <TableBody>{page.items.map(item => <TableRow key={item.movementId}>
            <TableCell dir="ltr" sx={{ wordBreak: 'break-all' }}>{item.movementId}</TableCell>
            <TableCell>{movements[item.movementType]}</TableCell><TableCell>{date.format(new Date(item.createdAt))}</TableCell>
            <TableCell>{item.status === 'PURCHASE_RECEIPT_COST_RECORDED' ? 'سند بهای خرید ثبت شده' : (item.reason ? reasons[item.reason] : 'نیازمند شواهد')}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </Box>}
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        <Button disabled={page.offset === 0} onClick={() => move(Math.max(0, page.offset - page.limit))}>صفحه قبل</Button>
        <Button disabled={!page.hasMore || page.offset + page.limit > MAX_OFFSET} onClick={() => move(page.offset + page.limit)}>صفحه بعد</Button>
      </Stack>
      {page.hasMore && page.offset + page.limit > MAX_OFFSET ? <Alert severity="warning">سقف صفحه‌بندی رسیده است؛ بازه زمانی کوتاه‌تری انتخاب کنید.</Alert> : null}
    </> : null}
  </Paper>;
}
