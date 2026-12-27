'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { costHistory, type CostHistory } from '@/lib/settings/inventory-cost-history-api';
import type { CostScope } from '@/lib/settings/inventory-cost-posting-api';
import { ApiClientError } from '@/lib/api/client';

export function InventoryCostHistoryPanel({ scope, disabled }: { scope: CostScope; disabled: boolean }) {
  const [result, setResult] = useState<CostHistory | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function load(beforeSequence?: number) {
    if (disabled || pending.current) return;
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setFailure(''); setResult(null);
    try {
      const next = await costHistory(scope, controller.signal, beforeSequence);
      if (!controller.signal.aborted) setResult(next);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error instanceof ApiClientError && error.code === 'AUTH_REAUTHENTICATION_REQUIRED'
        ? 'برای مشاهده سوابق مالی، تأیید تازه رمز و کد دومرحله‌ای لازم است.'
        : 'سوابق ثبت‌شده قابل تأیید نبود؛ دوباره تلاش کنید.');
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Paper variant="outlined" sx={{ mt: 3, p: 2 }} component="section" aria-label="تاریخچه ثبت‌های قطعی هزینه">
    <Typography variant="h6">تاریخچه ثبت‌های قطعی هزینه</Typography>
    <Typography sx={{ my: 1 }}>فقط ثبت‌های قطعی و تغییرناپذیر همین دامنه نمایش داده می‌شوند. مقدار موجودی فعلی، ارزش مالی لحظه‌ای یا تأیید تطبیق مدارک نیست. برای بررسی مجدد از فرم بالا استفاده کنید.</Typography>
    <Button variant="outlined" disabled={disabled || busy} onClick={() => void load()}>نمایش جدیدترین سوابق قطعی</Button>
    {busy && <Typography role="status">در حال خواندن سوابق…</Typography>}
    {failure && <Alert severity="error">{failure}</Alert>}
    {result && <Stack spacing={1} sx={{ mt: 2 }}>
      {!result.balance ? <Alert severity="warning">برای این دامنه مانده موجودی یافت نشد.</Alert> : <>
        <Typography>مقدار موجودی فیزیکی فعلی: {result.balance.onHand} (رزرو شده: {result.balance.reserved})</Typography>
        {result.latestSequence === null ? <Alert severity="info">هنوز هیچ ثبت مالی قطعی در این دامنه انجام نشده است.</Alert> : <>
          <Typography>آخرین شماره ثبت قطعی: {result.latestSequence}</Typography>
          {result.items.length === 0 ? <Alert severity="info">در این صفحه ثبت قطعی دیگری وجود ندارد.</Alert> :
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label="ثبت‌های قطعی هزینه">
                <TableHead><TableRow>{['ثبت', 'روش و نسخه', 'نوع ثبت', 'تعداد', 'ارزش مانده (ریال)', 'ورود هزینه (ریال)', 'بهای فروش‌رفته (ریال)', 'زمان ثبت'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
                <TableBody>{result.items.map(row => <TableRow key={row.sequence}>
                  <TableCell>{row.sequence}</TableCell>
                  <TableCell>{row.method === 'FIFO' ? 'FIFO' : 'میانگین موزون متحرک'} / {row.version}</TableCell>
                  <TableCell>{row.evidencedOpening ? 'انتقال ارزش افتتاحیه' : row.opening ? 'افتتاحیه صفر' : 'ثبت دوره'}</TableCell>
                  <TableCell>{row.quantity}</TableCell><TableCell>{row.remainingIrr}</TableCell>
                  <TableCell>{row.acquiredIrr}</TableCell><TableCell>{row.cogsIrr}</TableCell>
                  <TableCell><span dir="ltr">{row.postedAt}</span></TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </Box>}
          {result.nextBeforeSequence !== null && <Button disabled={disabled || busy} onClick={() => void load(result.nextBeforeSequence!)}>ثبت‌های قدیمی‌تر</Button>}
        </>}
      </>}
    </Stack>}
  </Paper>;
}
