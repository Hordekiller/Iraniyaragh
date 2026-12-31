'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Box, Button, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { InventoryCostCoverage, Warehouse } from '@iranyaragh/contracts';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canReadReceiptEvidence } from '@/lib/inventory/inventory-permissions';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { listWarehouses } from '@/lib/inventory/warehouses-api';
import { costCoverage } from '@/lib/settings/inventory-cost-coverage-api';
import { ApiClientError } from '@/lib/api/client';

export function InventoryCostCoveragePanel() {
  const { user, isRestoring } = useAuth();
  if (isRestoring || !canReadReceiptEvidence(user) || !canManageSettings(user)) return null;
  return <Coverage key={user?.userId} />;
}

const validId = (value: string) => /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u.test(value);
const statusLabel = { POSTED_CURRENT: 'ثبت قطعی تطبیق‌شده', VERIFIED_PREVIEW: 'پیش‌نمایش مستند (ثبت نشده)', EVIDENCE_REQUIRED: 'هزینه نامعلوم / نیازمند سند' };
const reasonLabel: Record<string, string> = {
  OPENING_EVIDENCE_REQUIRED: 'برای موجودی اولیه به شمارش و تاریخچه معتبر نیاز است.',
  OPENING_SOURCE_EVIDENCE_REQUIRED: 'سوابق افتتاحیه قابل تطبیق نیست.',
  METHOD_REQUIRED: 'روش هزینه را تعیین کنید.',
  RECEIPT_COST_EVIDENCE_REQUIRED: 'سند هزینه خرید لازم است.',
  MOVEMENT_ATTRIBUTION_POLICY_REQUIRED: 'نوع عملیات انبار هنوز مبنای هزینه پذیرفته‌شده ندارد.',
  SALE_EVIDENCE_REQUIRED: 'سند مصرف فروش قابل تطبیق نیست.',
  HISTORY_LIMIT: 'سوابق از محدوده بررسی بیشتر است.',
};
const money = (value: string | null) => value === null ? 'نامعلوم / بدون مبلغ قابل گزارش' : `${value} ریال`;

function Coverage() {
  const [warehouses, setWarehouses] = useState<Warehouse[] | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouseOffset, setWarehouseOffset] = useState(0);
  const [warehouseCount, setWarehouseCount] = useState(0);
  const [variantId, setVariantId] = useState('');
  const [result, setResult] = useState<InventoryCostCoverage | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const begin = () => {
    if (pending.current) return null;
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setFailure(''); setResult(null);
    return controller;
  };
  function finish(controller: AbortController) {
    if (pending.current === controller) pending.current = null;
    if (!controller.signal.aborted) setBusy(false);
  }
  function fail(controller: AbortController, error: unknown) {
    if (!controller.signal.aborted) setFailure(error instanceof ApiClientError && error.code === 'AUTH_REAUTHENTICATION_REQUIRED'
      ? 'برای مشاهده هزینه‌های داخلی، تأیید تازه رمز و کد دومرحله‌ای لازم است.'
      : 'اطلاعات قابل تأیید نبود؛ دوباره تلاش کنید.');
  }
  async function loadWarehouses(offset: number) {
    const controller = begin(); if (!controller) return;
    try {
      const data = await listWarehouses({ offset, limit: 20 }, controller.signal);
      if (!controller.signal.aborted) {
        setWarehouses(data.items); setWarehouseCount(data.count); setWarehouseOffset(offset); setWarehouseId('');
      }
    } catch (error) { fail(controller, error); }
    finally { finish(controller); }
  }
  async function load(afterBalanceId?: string) {
    if (!validId(warehouseId) || (variantId && !validId(variantId))) return;
    const controller = begin(); if (!controller) return;
    try {
      const data = await costCoverage({ warehouseId, ...(variantId ? { variantId } : {}) }, controller.signal, afterBalanceId);
      if (!controller.signal.aborted) setResult(data);
    } catch (error) { fail(controller,error); }
    finally { finish(controller); }
  }
  return <Paper component="section" sx={{ p: 3, mt: 2 }} dir="rtl" aria-label="پوشش هزینه مستند انبار">
    <Typography variant="h6">پوشش هزینه مستند انبار (داخلی)</Typography>
    <Typography sx={{ my: 1 }}>فقط موجودی دارای سوابق خرید، مصرف و مانده قابل تطبیق بر اساس روش هزینه گزارش می‌شود. هزینه نامعلوم با صفر یا قیمت خرید فعلی کالا جایگزین نمی‌شود. ثبت قطعی و پیش‌نمایش جدا هستند؛ جمع هر صفحه فقط مبالغ همان صفحه است، نه ارزش کل انبار.</Typography>
    <Button variant="outlined" disabled={busy} onClick={() => void loadWarehouses(0)}>دریافت انبارها</Button>
    {warehouses && <Box component="form" onSubmit={(event: FormEvent) => { event.preventDefault(); void load(); }}>
      <Stack spacing={2} sx={{ mt: 2 }}>
        {warehouses.length === 0 ? <Alert severity="info">انباری در این صفحه یافت نشد.</Alert> :
          <TextField select label="انبار گزارش هزینه" value={warehouseId} disabled={busy} onChange={event => {
            setWarehouseId(event.target.value); setResult(null); setFailure('');
          }} slotProps={{ select: { displayEmpty:true }, inputLabel: { shrink:true } }}>
            <MenuItem value="">انتخاب انبار</MenuItem>
            {warehouses.map(warehouse => <MenuItem key={warehouse.id} value={warehouse.id}>{warehouse.name} ({warehouse.code}){!warehouse.isActive ? ' — غیرفعال' : ''}</MenuItem>)}
          </TextField>}
        <Stack direction="row" spacing={1}>
          {warehouseOffset > 0 && <Button disabled={busy} onClick={() => void loadWarehouses(Math.max(0,warehouseOffset-20))}>انبارهای قبلی</Button>}
          {warehouseOffset + 20 < warehouseCount && <Button disabled={busy} onClick={() => void loadWarehouses(warehouseOffset+20)}>انبارهای بیشتر</Button>}
        </Stack>
        <TextField label="شناسه تنوع (اختیاری)" value={variantId} disabled={busy} onChange={event => { setVariantId(event.target.value); setResult(null); setFailure(''); }}
          slotProps={{ htmlInput: { dir: 'ltr', maxLength:128 } }} helperText="در حالت خالی، تمام تنوع‌های انبار به تفکیک موقعیت نمایش داده می‌شوند." />
        <Button type="submit" variant="contained" disabled={busy || !validId(warehouseId) || (!!variantId && !validId(variantId))}>بررسی هزینه‌های این انبار</Button>
      </Stack>
    </Box>}
    {busy && <Typography role="status">در حال بررسی پوشش هزینه…</Typography>}
    {failure && <Alert severity="error">{failure}</Alert>}
    {result && <Stack spacing={2} sx={{ mt: 2 }}>
      <Alert severity="info">مجموع ثبت قطعی تطبیق‌شده همین صفحه: {money(result.postedPageSubtotalIrr)}<br />مجموع پیش‌نمایش مستند همین صفحه: {money(result.previewPageSubtotalIrr)}<br />تعداد ردیف نیازمند سند: {result.evidenceRequiredPageCount}</Alert>
      <Typography>زمان گزارش: <span dir="ltr">{result.snapshotAt}</span></Typography>
      {!result.items.length ? <Alert severity="info">مانده موجودی در این دامنه یافت نشد.</Alert> :
        <Box sx={{ overflowX:'auto' }}>
          <Table size="small" aria-label="پوشش هزینه به تفکیک کالا و موقعیت">
            <TableHead><TableRow>{['کالا / موقعیت','موجودی فعلی','مقدار مستند','مقدار بدون ارزش','وضعیت / روش','مانده (ریال)'].map(label => <TableCell key={label}>{label}</TableCell>)}</TableRow></TableHead>
            <TableBody>{result.items.map(row => <TableRow key={row.balanceId}>
              <TableCell>{row.productName}<Typography component="div" variant="caption" dir="ltr">{row.sku} / {row.locationCode}</Typography>
                <Typography component="div" variant="caption" dir="ltr">{row.variantId} / {row.locationId}</Typography></TableCell>
              <TableCell>{row.onHand}<Typography component="div" variant="caption">{row.inventoryUnit}</Typography></TableCell>
              <TableCell>{row.knownQuantity}</TableCell><TableCell>{row.unvaluedQuantity}</TableCell>
              <TableCell>{statusLabel[row.status]}
                <Typography component="div" variant="caption">{row.method ? `${row.method === 'FIFO' ? 'FIFO' : 'میانگین موزون متحرک'} / ${row.policyVersion}` :
                  reasonLabel[row.reason ?? ''] ?? 'برای بررسی جزئیات، از فرم دفتر هزینه استفاده کنید.'}</Typography></TableCell>
              <TableCell>{money(row.remainingIrr)}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </Box>}
      {result.nextAfterBalanceId !== null && <Button disabled={busy} onClick={() => void load(result.nextAfterBalanceId!)}>ردیف‌های بعدی</Button>}
      <Typography variant="caption">برای افتتاحیه، ثبت قطعی و تاریخچه هر دامنه از بخش دفتر هزینه استفاده کنید. این گزارش چیزی ثبت یا فعال نمی‌کند.</Typography>
    </Stack>}
  </Paper>;
}
