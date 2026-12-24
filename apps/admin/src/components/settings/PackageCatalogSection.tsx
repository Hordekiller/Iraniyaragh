'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Paper, Stack, TextField, Typography } from '@mui/material';
import type { ShippingClass, ShippingPackageDetail, ShippingPackageRecord } from '@iranyaragh/contracts';
import { StatusChip } from '@/components/ui/StatusChip';
import { ApiAbortError, ApiClientError } from '@/lib/api/client';
import { executePackageCommand, listShippingPackages, readShippingPackage, type PackageCommand } from '@/lib/settings/shipping-packages-api';
import { buildPackageDraft, emptyPackageDraft, MEASUREMENTS, PACKAGE_CLASSES, validPackageText, type MeasurementKey, type PackageDraftFields } from '@/lib/settings/shipping-package-input';

const STATUS = { DRAFT: 'پیش‌نویس', APPROVED: 'تأیید فیزیکی', RETIRED: 'خارج از چرخه' } as const;
const DATE = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });
function packageError(cause: unknown) {
  if (cause instanceof ApiClientError) {
    if (cause.code === 'STALE_VERSION' || cause.code === 'CONFLICT') return 'نسخه یا وضعیت تغییر کرده است. جزئیات جدید را بررسی کنید.';
    if (cause.code === 'AUTH_REAUTHENTICATION_REQUIRED') return 'برای ثبت، تأیید تازهٔ رمز و کد دومرحله‌ای لازم است. پس از تأیید دوباره همان عملیات را بررسی کنید.';
    if (cause.code === 'FORBIDDEN') return 'مجوز لازم برای عملیات بسته‌بندی وجود ندارد.';
    if (cause.code === 'INVALID_REQUEST') return 'مقادیر اندازه‌گیری یا مدرک هزینه معتبر نیستند.';
    if (cause.code === 'IDEMPOTENCY_CONFLICT') return 'درخواست قبلی با این کلید متفاوت است؛ نسخهٔ جاری را مجدداً بررسی کنید.';
  }
  return 'دریافت یا ثبت اطلاعات بسته‌بندی ناموفق بود. دوباره تلاش کنید.';
}
function costLabel(row: ShippingPackageRecord) {
  return row.costKnown && row.costRial !== null ? `${row.costRial} ریال (ثبت‌شده)` : 'هزینه نامشخص';
}
function dateLabel(value: string) {
  return Number.isFinite(Date.parse(value)) ? DATE.format(new Date(value)) : 'نامشخص';
}

type Mode = { action: 'draft'; expectedRevision: number | null } | { action: 'approve' | 'retire'; code: string; expectedRevision: number };
export function PackageCatalogSection({ canManage, canApprove }: { canManage: boolean; canApprove: boolean }) {
  const [items, setItems] = useState<ShippingPackageRecord[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShippingPackageDetail | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [mode, setMode] = useState<Mode | null>(null);
  const [draft, setDraft] = useState<PackageDraftFields>(() => emptyPackageDraft());
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const alive = useRef(false);
  const requests = useRef(new Set<AbortController>());
  const detailRequest = useRef<AbortController | null>(null);
  const listRequest = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const pending = useRef<PackageCommand | null>(null);
  const locked = busy || uncertain;

  async function loadList(after: string | null) {
    listRequest.current?.abort();
    const controller = new AbortController(); listRequest.current = controller; requests.current.add(controller);
    setListLoading(true); setListError('');
    try {
      const page = await listShippingPackages(after, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      setItems(previous => after === null ? page.items : [...previous.filter(item => !page.items.some(row => row.code === item.code)), ...page.items]);
      setCursor(page.nextAfterCode);
    } catch (cause) {
      if (alive.current && !controller.signal.aborted && !(cause instanceof ApiAbortError)) setListError(packageError(cause));
    } finally { requests.current.delete(controller); if (alive.current && !controller.signal.aborted) setListLoading(false); }
  }
  async function loadDetail(code: string) {
    detailRequest.current?.abort();
    const controller = new AbortController(); detailRequest.current = controller; requests.current.add(controller);
    setDetail(null); setDetailLoading(true); setDetailError('');
    try {
      const row = await readShippingPackage(code, controller.signal);
      if (alive.current && !controller.signal.aborted && row.code === code) setDetail(row);
    } catch (cause) {
      if (alive.current && !controller.signal.aborted && !(cause instanceof ApiAbortError)) setDetailError(packageError(cause));
    } finally { requests.current.delete(controller); if (alive.current && !controller.signal.aborted) setDetailLoading(false); }
  }
  useEffect(() => {
    alive.current = true; void loadList(null);
    const activeRequests = requests.current;
    return () => { alive.current = false; for (const controller of activeRequests) controller.abort(); };
  }, []);

  function openDetail(code: string) {
    if (locked) return;
    setMode(null); setError(''); setNotice(''); void loadDetail(code);
  }
  function startDraft(row?: ShippingPackageDetail) {
    if (locked || !canManage) return;
    setDraft(emptyPackageDraft(row?.code, row?.title)); setMode({ action: 'draft', expectedRevision: row?.revision ?? null });
    setError(''); setNotice(''); setConfirmed(false);
  }
  function startTransition(action: 'approve' | 'retire', row: ShippingPackageDetail) {
    if (locked || !canApprove || !row.evidenceTracked || row.status === 'RETIRED' || (action === 'approve' && row.status !== 'DRAFT')) return;
    setMode({ action, code: row.code, expectedRevision: row.revision }); setReason(''); setError(''); setNotice(''); setConfirmed(false);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || !mode || (mode.action === 'draft' ? !canManage : !canApprove)) return;
    if (!pending.current) {
      const key = `package-${crypto.randomUUID()}`;
      if (mode.action === 'draft') {
        const body = buildPackageDraft(draft, mode.expectedRevision, Date.now());
        if (typeof body === 'string') { setError(body); return; }
        pending.current = { action: 'draft', code: draft.code, key, body };
      } else {
        if (!confirmed || !validPackageText(reason, 500)) { setError('تأیید اقدام و دلیل معتبر الزامی است.'); return; }
        pending.current = { action: mode.action, code: mode.code, key, body: { expectedRevision: mode.expectedRevision, reason: reason.trim().normalize('NFC') } };
      }
    }
    const command = pending.current;
    inFlight.current = true; setBusy(true); setError(''); setNotice('');
    const controller = new AbortController(); requests.current.add(controller);
    try {
      await executePackageCommand(command, controller.signal);
      if (!alive.current || controller.signal.aborted) return;
      pending.current = null; setUncertain(false); setMode(null); setNotice('دستور ثبت شد. نسخهٔ جاری از سرور دریافت می‌شود؛ استفاده در خرید مشتری فعال نشده است.');
      // A retry can return a historical revision. Always read current state instead of applying the command output.
      void loadList(null); void loadDetail(command.code);
    } catch (cause) {
      if (!alive.current || controller.signal.aborted) return;
      const ambiguous = !(cause instanceof ApiClientError) || cause.statusCode >= 500;
      setUncertain(ambiguous); setError(packageError(cause));
      if (!ambiguous) {
        pending.current = null;
        if (cause instanceof ApiClientError && ['STALE_VERSION', 'CONFLICT', 'IDEMPOTENCY_CONFLICT'].includes(cause.code)) {
          setMode(null); void loadList(null); void loadDetail(command.code);
        }
      }
    } finally { requests.current.delete(controller); inFlight.current = false; if (alive.current) setBusy(false); }
  }

  return <Paper component="section" aria-labelledby="package-catalog-heading" sx={{ p: { xs: 2, sm: 3 } }}>
    <Stack spacing={2}>
      <Typography id="package-catalog-heading" variant="h5">کاتالوگ بسته‌بندی و لجستیک</Typography>
      <Alert severity="info">این بخش فقط برای ثبت شواهد بسته‌بندی است؛ حتی بستهٔ تأییدشده در محاسبه هزینه ارسال مشتری فعال نمی‌شود.</Alert>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button onClick={() => {setMode(null); setDetail(null); detailRequest.current?.abort(); setDetailLoading(false); void loadList(null);}} disabled={locked || listLoading}>دریافت فهرست جدید</Button>
        {canManage && <Button variant="outlined" onClick={() => startDraft()} disabled={locked}>بسته‌بندی جدید</Button>}
      </Stack>
      {listLoading && <Typography role="status">در حال دریافت فهرست بسته‌بندی…</Typography>}
      {listError && <Alert severity="error">{listError}</Alert>}
      {!listLoading && !listError && items.length === 0 && <Typography color="text.secondary">هیچ بسته‌بندی ثبت نشده است.</Typography>}
      {items.map(row => <Stack key={row.code} direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1} sx={{ borderBottom: 1, borderColor: 'divider', pb: 1 }}>
        <Box sx={{ flex: 1 }}><Typography>{row.title} — <bdi>{row.code}</bdi></Typography><Typography variant="caption">نسخه {row.revision} · {costLabel(row)}</Typography></Box>
        <StatusChip label={STATUS[row.status]} tone={row.status === 'APPROVED' ? 'success' : 'neutral'} />
        <Button disabled={locked} onClick={() => openDetail(row.code)}>جزئیات {row.code}</Button>
      </Stack>)}
      {cursor && <Button disabled={locked || listLoading} onClick={() => void loadList(cursor)}>نمایش بیشتر</Button>}
      {detailLoading && <Typography role="status">در حال دریافت جزئیات بسته‌بندی…</Typography>}
      {detailError && <Alert severity="error">{detailError}</Alert>}
      {notice && <Alert severity="success">{notice}</Alert>}
      {detail && <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
        <Stack spacing={1}>
          <Typography variant="h6">{detail.title} · نسخه {detail.revision}</Typography>
          <Typography>وضعیت: {STATUS[detail.status]} · {detail.physicalApproved ? 'تأیید فیزیکی ثبت شده' : 'تأیید فیزیکی ندارد'}</Typography>
          <Typography>آخرین اندازه‌گیری: {dateLabel(detail.measuredAt)}</Typography>
          <Typography>هزینه: {costLabel(detail)}</Typography>
          <Typography>مدرک هزینه: {detail.costEvidenceReference ? <bdi>{detail.costEvidenceReference}</bdi> : 'ثبت نشده'}</Typography>
          <Typography>دلیل ثبت: {detail.recordedReason}</Typography>
          <Typography variant="caption">شناسه ثبت‌کننده: <bdi>{detail.recordedActorId}</bdi></Typography>
          {!detail.evidenceTracked && <Alert severity="warning">این نسخه شواهد دستور ثبت‌شده ندارد؛ برای بررسی باید پیش‌نویس اندازه‌گیری‌شدهٔ جدید بسازید.</Alert>}
          {(Object.keys(MEASUREMENTS) as MeasurementKey[]).map(field => <Typography variant="body2" key={field}>{MEASUREMENTS[field]}: {detail[field]}</Typography>)}
          <Typography>کلاس حمل: {detail.allowedClasses.map(value => PACKAGE_CLASSES[value]).join('، ')}</Typography>
          <Typography>حفاظت کالای شکننده: {detail.protectsFragile ? 'بله' : 'خیر'}</Typography>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            {canManage && <Button disabled={locked} onClick={() => startDraft(detail)}>پیش‌نویس اندازه‌گیری جدید</Button>}
            {canApprove && detail.evidenceTracked && detail.status === 'DRAFT' && <Button disabled={locked} onClick={() => startTransition('approve', detail)}>تأیید فیزیکی این نسخه</Button>}
            {canApprove && detail.evidenceTracked && detail.status !== 'RETIRED' && <Button disabled={locked} color="warning" onClick={() => startTransition('retire', detail)}>خارج کردن این نسخه از چرخه</Button>}
          </Stack>
        </Stack>
      </Box>}
      {error && <Alert severity="error">{uncertain ? 'نتیجهٔ ثبت مشخص نیست. فقط با همان درخواست و کلید، دوباره بررسی کنید.' : error}</Alert>}
      {mode && <Box component="form" onSubmit={event => void submit(event)} noValidate>
        <Box component="fieldset" disabled={locked} sx={{ border: 0, m: 0, p: 0 }}>
          <Stack spacing={2}>
            {mode.action === 'draft' ? <>
              <Typography variant="h6">ثبت پیش‌نویس اندازه‌گیری</Typography>
              {mode.expectedRevision !== null && <Alert severity="warning">ثبت نسخهٔ جدید، تأیید قبلی را جایگزین می‌کند. اندازه‌ها و شواهد هزینه را دوباره از واقعیت وارد کنید.</Alert>}
              <TextField label="کد بسته‌بندی (لاتین)" value={draft.code} onChange={event => setDraft(value => ({ ...value, code: event.target.value }))} disabled={mode.expectedRevision !== null} required />
              <TextField label="عنوان بسته‌بندی" value={draft.title} onChange={event => setDraft(value => ({ ...value, title: event.target.value }))} required />
              {(Object.keys(MEASUREMENTS) as MeasurementKey[]).map(field => <TextField key={field} label={MEASUREMENTS[field]} value={draft.measures[field]} inputProps={{ inputMode: 'numeric' }} onChange={event => setDraft(value => ({ ...value, measures: { ...value.measures, [field]: event.target.value } }))} required />)}
              <TextField type="datetime-local" label="زمان واقعی اندازه‌گیری (ساعت محلی دستگاه)" value={draft.measuredAt} slotProps={{ inputLabel: { shrink: true } }} onChange={event => setDraft(value => ({ ...value, measuredAt: event.target.value }))} required />
              <Typography>کلاس‌های حمل مجاز</Typography>
              <Stack direction="row" flexWrap="wrap">{(Object.entries(PACKAGE_CLASSES) as [ShippingClass, string][]).map(([code, label]) => <FormControlLabel key={code} label={label} control={<Checkbox checked={draft.classes.includes(code)} onChange={(_, checked) => setDraft(value => ({ ...value, classes: checked ? [...value.classes, code] : value.classes.filter(item => item !== code) }))} />} />)}</Stack>
              <FormControlLabel label="محافظت واقعی از کالای شکننده" control={<Checkbox checked={draft.protectsFragile} onChange={(_, checked) => setDraft(value => ({ ...value, protectsFragile: checked }))} />} />
              <FormControlLabel label="هزینهٔ بسته‌بندی با مدرک معتبر مشخص است" control={<Checkbox checked={draft.costKnown} onChange={(_, checked) => setDraft(value => ({ ...value, costKnown: checked }))} />} />
              {draft.costKnown ? <><TextField label="هزینهٔ مستند بسته‌بندی (ریال)" value={draft.cost} onChange={event => setDraft(value => ({ ...value, cost: event.target.value }))} required helperText="صفر فقط با مدرک معتبر؛ هیچ مبلغی حدس نزنید." />
                <TextField label="شناسهٔ غیرحساس مدرک هزینه" value={draft.evidence} onChange={event => setDraft(value => ({ ...value, evidence: event.target.value }))} required /></> : <Typography>هزینه نامشخص ذخیره می‌شود؛ صفر فرض نمی‌شود.</Typography>}
              <TextField label="دلیل ثبت پیش‌نویس" value={draft.reason} onChange={event => setDraft(value => ({ ...value, reason: event.target.value }))} required helperText="بدون اطلاعات مشتری، رمز یا داده حساس" />
            </> : <>
              <Alert severity="warning">{mode.action === 'approve' ? 'فقط اندازه‌های همین نسخه را تأیید می‌کنید؛ استفاده در خرید فعال نمی‌شود.' : 'این نسخه از چرخه خارج می‌شود؛ سوابق حفظ خواهند شد.'} نسخه {mode.expectedRevision} · {mode.code}</Alert>
              <TextField label="دلیل عملیات" value={reason} onChange={event => setReason(event.target.value)} required helperText="بدون اطلاعات مشتری یا داده حساس" />
              <FormControlLabel label="این نسخه و اقدام را بررسی و تأیید کردم" control={<Checkbox checked={confirmed} onChange={(_, checked) => setConfirmed(checked)} />} />
            </>}
          </Stack>
        </Box>
        <Stack direction="row" gap={1} flexWrap="wrap" mt={2}>
          <Button type="submit" variant="contained" disabled={busy || (mode.action === 'draft' ? !canManage : !canApprove)}>{uncertain ? 'بررسی دوباره همان درخواست' : mode.action === 'draft' ? 'ثبت پیش‌نویس' : mode.action === 'approve' ? 'ثبت تأیید فیزیکی' : 'ثبت خروج از چرخه'}</Button>
          <Button type="button" disabled={locked} onClick={() => {setMode(null); setError('');}}>انصراف</Button>
        </Stack>
      </Box>}
    </Stack>
  </Paper>;
}
