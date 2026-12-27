'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Paper, Stack, TextField, Typography } from '@mui/material';
import { costPosting, type CostPosting, type CostScope } from '@/lib/settings/inventory-cost-posting-api';
import { ApiClientError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { canReadReceiptEvidence } from '@/lib/inventory/inventory-permissions';
import { canManageSettings } from '@/lib/settings/settings-permissions';
import { InventoryCostHistoryPanel } from './InventoryCostHistoryPanel';

const labels: Record<keyof CostScope,string> = { warehouseId: 'شناسه انبار', locationId: 'شناسه موقعیت', variantId: 'شناسه تنوع کالا' };
const blockers: Record<string,string> = {
  BALANCE_REQUIRED: 'مانده موجودی قابل تطبیق نیست.',
  METHOD_REQUIRED: 'روش هزینه مصوب تعیین نشده است.',
  HISTORY_LIMIT: 'تاریخچه خارج از محدوده بررسی است.',
  OPENING_EVIDENCE_REQUIRED: 'موجودی اولیه مستند و قابل تأیید نیست.',
  OPENING_SOURCE_EVIDENCE_REQUIRED: 'شمارش تأییدشده و تمام اسناد معتبر خرید و فروش با موجودی تطبیق ندارند یا ناقص‌اند.',
  OPENING_SOURCE_CHANGED: 'مدارک افتتاحیه ثبت‌شده تغییر کرده‌اند؛ تطبیق مجدد لازم است.',
  OPENING_RESERVATION_REQUIRED: 'رزرو فعال یا مغایرت رزرو وجود دارد؛ ابتدا از مسیر قانونی عملیات انبار تطبیق دهید.',
  OPENING_ALREADY_POSTED: 'افتتاحیه این دامنه قبلاً ثبت شده است؛ برای ثبت‌های بعدی شناسه شمارش را خالی بگذارید.',
  CURRENT: 'ثبت جدید لازم نیست؛ آخرین ثبت به‌روز است.',
  SOURCE_CHANGED: 'مدارک مبنای ثبت قبلی تغییر کرده‌اند.',
  UNMATCHED_CONSUMPTION: 'مصرف کالا با سند سفارش تطبیق ندارد.',
  SALE_EVIDENCE_REQUIRED: 'سند فروش قابل تطبیق نیست.',
  QUANTITY_MISMATCH: 'مقدار موجودی تطبیق ندارد.',
  RECEIPT_TOTAL_MISMATCH: 'مجموع دریافت کالا از سفارش خرید با اسناد دریافت تطبیق ندارد.',
  MOVEMENT_SOURCE_AUDIT_REQUIRED: 'سند ثبت عملیات خرید یا مصرف فروش معتبر و قابل تطبیق نیست.',
  NONPHYSICAL_MOVEMENT_MISMATCH: 'ثبت رزرو یا آزادسازی برخلاف قاعده موجودی فیزیکی را تغییر داده است؛ ابتدا سوابق انبار را تطبیق دهید.',
};
const methodLabel = (method: string) => method === 'FIFO' ? 'FIFO' : 'میانگین موزون متحرک';
const valid = (scope: CostScope) => Object.values(scope).every(value => /^[A-Za-z0-9_-]{1,128}(?![\s\S])/u.test(value));
export function InventoryCostPostingPanel() {
  const { user, isRestoring } = useAuth();
  if (isRestoring || !canReadReceiptEvidence(user) || !canManageSettings(user)) return null;
  return <Editor key={user?.userId} />;
}
function Editor() {
  const [scope,setScope] = useState<CostScope>({ warehouseId: '', locationId: '', variantId: '' });
  const [result,setResult] = useState<CostPosting|null>(null);
  const [checked,setChecked] = useState(false);
  const [stocktakeId,setStocktakeId] = useState('');
  const [historyVerified,setHistoryVerified] = useState(false);
  const evidenceValid = !stocktakeId || (/^[A-Za-z0-9_-]{1,128}(?![\s\S])/u.test(stocktakeId) && historyVerified);
  const [busy,setBusy] = useState(false);
  const [failure,setFailure] = useState('');
  const pending = useRef<AbortController|null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function change(key: keyof CostScope, value: string) {
    setScope(old => ({ ...old, [key]: value })); setStocktakeId(''); setHistoryVerified(false); setResult(null); setChecked(false); setFailure('');
  }
  async function run(approval?: string) {
    if (pending.current || !valid(scope) || !evidenceValid) return;
    if (approval && (!checked || result?.state !== 'READY' || result.approval !== approval)) return;
    const controller = new AbortController(); pending.current = controller; setBusy(true); setFailure(''); setChecked(false);
    if (!approval) setResult(null);
    try {
      const next = stocktakeId
        ? await costPosting(scope,controller.signal,approval,{openingStocktakeItemId:stocktakeId,historyVerified:true})
        : await costPosting(scope,controller.signal,approval);
      if (!controller.signal.aborted) { setResult(next); if (next.state==='POSTED') { setStocktakeId(''); setHistoryVerified(false); } }
    } catch (error) {
      if (!controller.signal.aborted) {
        setResult(null);
        setFailure(error instanceof ApiClientError && error.code === 'AUTH_REAUTHENTICATION_REQUIRED'
          ? 'برای بررسی یا ثبت، تأیید تازه رمز و کد دومرحله‌ای لازم است.'
          : 'نتیجه تأیید نشد. ابتدا دوباره مانده و آخرین ثبت را بررسی کنید.');
      }
    } finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  return <Paper component="section" sx={{ p: 3, mt: 2 }} dir="rtl" aria-label="بررسی دفتر هزینه">
    <Typography variant="h6">بررسی دفتر هزینه و ثبت کنترل‌شده</Typography>
    <Typography sx={{ my: 1 }}>مبالغ دقیق ریال برای همین انبار، موقعیت و تنوع است. ثبت جدید روش مصوب را فقط در نقطهٔ تطبیق‌شده اعمال می‌کند؛ برای موجودی با هزینه نامعلوم ثبت انجام نمی‌شود.</Typography>
    <Box component="form" onSubmit={(event: FormEvent) => { event.preventDefault(); void run(); }}>
      <Stack spacing={2}>
        {(Object.keys(labels) as Array<keyof CostScope>).map(key => <TextField key={key} label={labels[key]} value={scope[key]} required disabled={busy} onChange={event => change(key,event.target.value)} slotProps={{ htmlInput: { maxLength: 128, dir: 'ltr' } }} />)}
        <TextField label="شناسه ردیف شمارش تأییدشده (فقط افتتاحیه موجودی قبلی)" value={stocktakeId} disabled={busy} onChange={event => {
          setStocktakeId(event.target.value); setHistoryVerified(false); setResult(null); setChecked(false); setFailure('');
        }} slotProps={{ htmlInput: { maxLength:128, dir:'ltr' } }} helperText="فقط ردیف شمارش کامل و بدون مغایرت در همین دامنه؛ برای دامنه جدید یا ثبت بعدی خالی بگذارید." />
        {stocktakeId && <FormControlLabel control={<Checkbox checked={historyVerified} disabled={busy} onChange={event=>{
          setHistoryVerified(event.target.checked); setResult(null); setChecked(false); setFailure('');
        }} />} label="تمام تاریخچه از موجودی صفر، اسناد خرید واقعی و اسناد مصرف فروش و شمارش را بررسی کرده‌ام؛ هیچ هزینه یا موجودی حدسی وجود ندارد." />}
        <Button type="submit" variant="outlined" disabled={busy || !valid(scope) || !evidenceValid}>بررسی آخرین ثبت و مانده</Button>
      </Stack>
    </Box>
    {busy && <Typography role="status">در حال بررسی…</Typography>}
    {failure && <Alert severity="error">{failure}</Alert>}
    {result && <Stack spacing={1} sx={{ mt: 2 }}>
      {result.posted && <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography>آخرین ثبت قطعی در این دامنه: {result.posted.sequence}</Typography>
        <Typography>روش: {methodLabel(result.posted.method)}؛ نسخه: {result.posted.version}</Typography>
        <Typography>مقدار: {result.posted.quantity}</Typography>
        <Typography>ارزش مانده: {result.posted.remainingIrr} ریال</Typography>
        <Typography>{result.posted.evidencedOpening ? 'ارزش انتقالی افتتاحیه' : 'ورود هزینه در همین ثبت'}: {result.posted.acquiredIrr} ریال</Typography>
        <Typography>بهای کالای فروش‌رفته در همین ثبت: {result.posted.cogsIrr} ریال</Typography>
        <Typography>زمان ثبت: <span dir="ltr">{result.posted.postedAt}</span></Typography>
      </Paper>}
      {result.state === 'BLOCKED' && <Alert severity="warning">{blockers[result.reason ?? ''] ?? 'سند یا سیاست معتبر برای ثبت موجود نیست.'}
        {result.reason === 'OPENING_EVIDENCE_REQUIRED' && <Typography sx={{ mt: 1 }}>{result.posted
          ? 'تغییر روش برای این دامنه فقط پس از تطبیق ثبت‌های روش قبلی و صفر شدن واقعی موجودی و رزروها ممکن است.'
          : 'برای افتتاحیه موجودی قبلی، شناسه ردیف شمارش تأییدشده را همراه با تأیید کامل بودن سوابق ثبت کنید. اگر سوابق خرید و مصرف ناقص یا شامل تعدیل یا انتقال نامستند باشند، این مسیر قابل استفاده نیست. موجودی یا هزینه را برای عبور از کنترل تغییر ندهید.'}</Typography>}
      </Alert>}
      {result.state === 'POSTED' && <Alert severity="success">ثبت قطعی با پاسخ سرور تأیید شد.</Alert>}
      {(result.state === 'READY' || result.state === 'DISABLED') && <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography>پیش‌نمایش (ثبت نشده): {methodLabel(result.method!)}؛ نسخه: {result.version}</Typography>
        {result.evidencedOpening ? <Alert severity="info">ثبت افتتاحیه از مدارک واقعی؛ فقط ارزش مانده به‌عنوان مبنای آتی ثبت می‌شود، نه بهای فروش گذشته.</Alert> : result.opening && <Typography>نقطه شروع یا تغییر روش با موجودی صفر</Typography>}
        <Typography>ارزش مانده محاسبه‌شده: {result.remainingIrr} ریال</Typography>
        <Typography>{result.evidencedOpening ? 'ارزش انتقالی افتتاحیه' : 'ورود هزینه جدید'}: {result.acquiredIrr} ریال</Typography>
        <Typography>بهای کالای فروش‌رفته جدید: {result.cogsIrr} ریال</Typography>
        {result.state === 'DISABLED' ? <Alert severity="info">ثبت مالی در سرور غیرفعال است؛ این فقط پیش‌نمایش است.</Alert> : <>
          <FormControlLabel control={<Checkbox checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />} label="دامنه، نسخه و مبالغ بالا را بررسی و تأیید می‌کنم." />
          <Button variant="contained" disabled={busy || !checked} onClick={() => void run(result.approval!)}>ثبت قطعی همین پیش‌نمایش</Button>
        </>}
      </Paper>}
    </Stack>}
    {valid(scope) && <InventoryCostHistoryPanel key={JSON.stringify([scope, result?.posted?.sequence])} scope={scope} disabled={busy} />}
  </Paper>;
}
