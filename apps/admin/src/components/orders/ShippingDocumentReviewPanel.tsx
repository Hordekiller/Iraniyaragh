'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ApiClientError } from '@/lib/api/client';
import { formatRial } from '@/lib/orders/orders-labels';
import { shippingDocumentReviewApi, type DocumentReviewDetail, type DocumentReviewInput } from '@/lib/shipments/shipping-document-review-api';
import { buildDocumentReview, completeDocumentedCosts, emptyDocumentReview, requiresDocumentedZero } from './document-review-input';

const cost = (value: string | null) => value === null ? 'نامشخص' : formatRial(value);
const localDate = (value: string) => new Date(value).toLocaleString('fa-IR');
export function ShippingDocumentReviewPanel({ orderId, actorId }: { orderId: string; actorId: string }) {
  // Mounted only for the separate attest permission; backend still requires fresh MFA.
  const [detail, setDetail] = useState<DocumentReviewDetail | null>(null);
  const [draft, setDraft] = useState(emptyDocumentReview);
  const [pending, setPending] = useState<{ revision: number; input: DocumentReviewInput; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const lock = useRef(false);
  useEffect(() => () => request.current?.abort(), []);
  function clear() { setDetail(null); setDraft(emptyDocumentReview()); }
  async function load(signal: AbortSignal) {
    try {
      const current = await shippingDocumentReviewApi.current(orderId, signal);
      if (signal.aborted) return;
      if (current.evidence.orderId !== orderId || !current.evidence.isCurrent || current.providerVerified !== false || current.financialAdjustmentAuthorized !== false ||
        (current.review && (current.review.evidenceRevisionId !== current.evidence.id || current.review.orderId !== orderId || current.review.providerVerified !== false || current.review.financialAdjustmentAuthorized !== false))) {
        throw new Error('مرجع فعلی بررسی معتبر نیست؛ دوباره دریافت کنید.');
      }
      setDetail(current);
    } catch (failure) {
      if (signal.aborted) return;
      if (failure instanceof ApiClientError && failure.statusCode === 404) { setMessage('هنوز وزن‌کشی ثبت نشده است.'); return; }
      throw failure;
    }
  }
  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setMessage('');
    try { await operation(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'عملیات تأیید نشد.'); }
    finally { lock.current = false; if (!controller.signal.aborted) setBusy(false); }
  }
  function refresh() {
    if (pending || lock.current) return;
    clear(); void run(load);
  }
  function submit() {
    if (lock.current || (!detail && !pending)) return;
    let command = pending;
    if (!command && detail) {
      try { command = { revision: detail.evidence.revision, input: buildDocumentReview(detail, actorId, draft), key: crypto.randomUUID() }; }
      catch (e) { setError((e as Error).message); return; }
      setPending(command);
    }
    if (!command) return;
    const exact = command;
    void run(async signal => {
      try {
        const saved = await shippingDocumentReviewApi.record(orderId, exact.revision, exact.input, exact.key, signal);
        if (signal.aborted) return;
        if (saved.status !== exact.input.decision || saved.providerVerified !== false || saved.financialAdjustmentAuthorized !== false) throw new Error('نتیجه مستندات تأیید نشد.');
        setPending(null); clear();
        setMessage('نظر مستند ثبت شد؛ تأیید حامل یا مجوز مالی نیست.');
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof ApiClientError && [400, 409].includes(e.statusCode)) {
          setPending(null); clear();
          await load(signal);
        }
        throw e;
      }
      await load(signal);
    });
  }
  const eligible = detail && detail.evidence.measurementActorId !== actorId && !!actorId;
  const disabled = busy || !!pending;
  const canAttest = detail ? completeDocumentedCosts(detail) : false;
  const zeroRequired = detail ? requiresDocumentedZero(detail) : false;
  return <Card><CardContent><Stack spacing={2}>
    <Typography variant="h6">بازبینی مستقل مستندات هزینه حمل</Typography>
    <Alert severity="warning">صرفاً نظر مستند بازبین مستقل؛ تأیید شرکت حمل نیست و هیچ مجوز دریافت مبلغ، استرداد، تسویه یا تغییر فاکتور ایجاد نمی‌کند.</Alert>
    {message && <Alert severity="info">{message}</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <Button disabled={disabled} onClick={refresh}>دریافت مستندات نسخه فعلی (خصوصی)</Button>
      <Button disabled={disabled || !detail} onClick={() => { clear(); setError(''); setMessage(''); }}>بستن مستندات خصوصی</Button>
    </Stack>
    {detail && <Box sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">نسخه فعلی وزن‌کشی: {detail.evidence.revision}</Typography>
      <Typography>وزن کالا / بسته / کل: {detail.evidence.goodsWeightGrams} / {detail.evidence.packagingWeightGrams} / {detail.evidence.grossWeightGrams} گرم</Typography>
      <Typography>ابعاد: {detail.evidence.outerLengthMm} × {detail.evidence.outerWidthMm} × {detail.evidence.outerHeightMm} میلی‌متر · {localDate(detail.evidence.measuredAt)}</Typography>
      <Typography>مرجع وزن‌کشی: {detail.evidence.weighingReference} · ثبت‌کننده: {detail.evidence.measurementActorId}</Typography>
      <Typography>حامل: {detail.evidence.carrier ?? 'نامشخص'}</Typography>
      <Typography>هزینه ثبت‌شده حامل: {cost(detail.evidence.carrierCostRial)} · مرجع: {detail.evidence.carrierCostReference ?? 'نامشخص'}{detail.evidence.carrierCostRecordedAt && ` · ${localDate(detail.evidence.carrierCostRecordedAt)}`}</Typography>
      <Typography>هزینه ثبت‌شده بسته‌بندی: {cost(detail.evidence.packagingCostRial)} · مرجع: {detail.evidence.packagingCostReference ?? 'نامشخص'}{detail.evidence.packagingCostRecordedAt && ` · ${localDate(detail.evidence.packagingCostRecordedAt)}`}</Typography>
      {detail.review ? <>
        <Typography fontWeight="bold">نسخه بازبینی {detail.review.revision} · {detail.review.status === 'STAFF_DOCUMENTS_ATTESTED' ? 'مستندات توسط کارمند گواهی شده (تأیید خارجی نشده)' : 'رد مستندات'}</Typography>
        <Typography>بازبین: {detail.review.reviewerId} · علت: {detail.review.recordedReason} · {localDate(detail.review.createdAt)}</Typography>
        <Typography>مرجع بازبینی: {detail.review.reviewReference ?? 'نامشخص'} · شناسه رسید حامل: {detail.review.carrierReceiptIdentifier ?? 'نامشخص'}</Typography>
        <Typography>بازبینی اسناد: {detail.review.documentsInspected ? 'بله' : 'خیر'} · عدم هم‌پوشانی: {detail.review.nonOverlappingCostsConfirmed ? 'بله' : 'خیر'} · گواهی مستند صفر: {detail.review.documentedZeroConfirmed ? 'بله' : 'خیر'}</Typography>
      </> : <Typography>بازبینی ثبت نشده است.</Typography>}
      {!eligible && <Alert severity="warning">ثبت‌کننده وزن‌کشی نمی‌تواند همان مستندات را بازبینی کند.</Alert>}
      {!canAttest && <Alert severity="warning">هزینه و مرجع مستند هر دو بخش باید ثبت شده باشد. هزینه نامشخص صفر نیست. در این حالت فقط رد مستندات ممکن است.</Alert>}
    </Box>}
    {eligible && <Stack spacing={2}>
      <TextField select disabled={disabled} label="تصمیم مستقل بازبینی" value={draft.decision} onChange={e => setDraft({ ...emptyDocumentReview(), decision: e.target.value as typeof draft.decision })}>
        <MenuItem value="">انتخاب کنید</MenuItem><MenuItem value="STAFF_DOCUMENTS_ATTESTED" disabled={!canAttest}>گواهی مشاهده مستندات (بدون تأیید خارجی)</MenuItem><MenuItem value="REJECTED">رد مستندات</MenuItem>
      </TextField>
      {draft.decision && <>
        <TextField disabled={disabled} label="مرجع بازبینی" value={draft.reference} onChange={e => setDraft(old => ({ ...old, reference: e.target.value }))} helperText="شناسه داخلی غیرحساس؛ نه رمز یا اطلاعات شخصی." inputProps={{ maxLength: 160, dir: 'ltr' }} />
        <TextField disabled={disabled} label="علت تصمیم" value={draft.reason} onChange={e => setDraft(old => ({ ...old, reason: e.target.value }))} inputProps={{ maxLength: 500 }} />
      </>}
      {draft.decision === 'STAFF_DOCUMENTS_ATTESTED' && <>
        <TextField disabled={disabled} label="شناسه یکتای رسید حامل (حروف لاتین بزرگ)" value={draft.receipt} onChange={e => setDraft(old => ({ ...old, receipt: e.target.value }))} inputProps={{ maxLength: 128, dir: 'ltr' }} helperText="شناسه رسید واقعی، بدون تبدیل یا حدس." />
        <FormControlLabel label="اسناد هزینه را بررسی کرده‌ام" control={<Checkbox disabled={disabled} checked={draft.documentsInspected} onChange={e => setDraft(old => ({ ...old, documentsInspected: e.target.checked }))} />} />
        <FormControlLabel label="تأیید می‌کنم هزینه حامل و بسته‌بندی هم‌پوشانی ندارند" control={<Checkbox disabled={disabled} checked={draft.nonOverlappingCostsConfirmed} onChange={e => setDraft(old => ({ ...old, nonOverlappingCostsConfirmed: e.target.checked }))} />} />
        {zeroRequired && <FormControlLabel label="مبلغ صفر مستند است، نه هزینه نامشخص" control={<Checkbox disabled={disabled} checked={draft.documentedZeroConfirmed} onChange={e => setDraft(old => ({ ...old, documentedZeroConfirmed: e.target.checked }))} />} />}
      </>}
      {pending && <Alert severity="warning">نتیجه ممکن است نامشخص باشد؛ تلاش مجدد فقط همان تصمیم و شناسه درخواست را ارسال می‌کند.</Alert>}
      <Button variant="contained" disabled={busy || (!draft.decision && !pending)} onClick={submit}>{pending ? 'تلاش مجدد همان بازبینی' : 'ثبت نظر مستند مستقل'}</Button>
    </Stack>}
  </Stack></CardContent></Card>;
}
