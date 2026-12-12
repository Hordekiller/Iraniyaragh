'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { OperationalReportQuery, SalesSource, SalesSourceReportRow } from '@iranyaragh/contracts';
import { formatCount, formatIrr } from '@/lib/dashboard/dashboard-format';
import { readSalesSources } from '@/lib/reports/operational-report-api';

const sourceNames: Record<SalesSource, string> = { TOROB: 'ترب', EMALLS: 'ایمالز', ANDROID_APP: 'اپلیکیشن اندروید' };

export function SalesSourcesReport({ query }: Readonly<{ query: OperationalReportQuery }>) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SalesSourceReportRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    void readSalesSources(query, abort.signal).then(rows => {
      if (!abort.signal.aborted) setItems(rows);
    }).catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    });
    return () => abort.abort();
  }, [open, query, retry]);

  return <Paper variant="outlined" sx={{ p: 2 }}><Stack spacing={2}>
    <Typography component="h2" fontWeight={700}>منبع فروش آنلاین</Typography>
    {!open && <Button sx={{ alignSelf: 'start' }} onClick={() => setOpen(true)}>مشاهدهٔ گزارش کانال‌ها</Button>}
    {open && <>
      <Typography variant="body2">مبالغ این جدول، تسویه‌های تأییدشدهٔ درگاه زنده در بازهٔ گزارش، پیش از کسر بازپرداخت‌اند. منبع براساس اطلاعات گزارش‌شده هنگام خرید ثبت می‌شود.</Typography>
      {failed ? <Alert severity="error" action={<Button onClick={() => {
        setItems(null);
        setFailed(false);
        setRetry(value => value + 1);
      }}>تلاش دوباره</Button>}>گزارش منبع فروش دریافت نشد.</Alert> : items === null ? <Typography role="status">در حال دریافت گزارش…</Typography> :
        items.length === 0 ? <Typography variant="body2">تسویهٔ تأییدشده‌ای در این بازه ثبت نشده است.</Typography> : <Table size="small" aria-label="تسویه‌ها به تفکیک منبع گزارش‌شده">
          <TableHead><TableRow>
            <TableCell>منبع</TableCell><TableCell>تعداد سفارش</TableCell><TableCell>مبلغ تسویه</TableCell>
          </TableRow></TableHead>
          <TableBody>{items.map(row => <TableRow key={row.source ?? 'unknown'}>
            <TableCell>{row.source ? sourceNames[row.source] : 'ثبت نشده'}</TableCell>
            <TableCell>{formatCount(row.orderCount)}</TableCell>
            <TableCell>{formatIrr(row.providerSettled.amount)}</TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    </>}
  </Stack></Paper>;
}
