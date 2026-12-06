import { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Rating, Stack, TextField, Typography } from '@mui/material';
import type { AdminReviewSummary, ReviewProductOption } from '@iranyaragh/contracts';
import { createReview, editReview, newReviewCommandKey, verifyReview } from '@/lib/reviews/review-api';
import { reviewErrorText } from '@/lib/reviews/review-labels';
import { ReviewProductPicker } from './ReviewProductPicker';

export type ReviewEntry = { kind: 'create' } | { kind: 'edit' | 'verify'; review: AdminReviewSummary };

export function ReviewEntryDialog({ entry, onClose, onSaved }: { entry: ReviewEntry; onClose: () => void; onSaved: () => void }) {
  const review = entry.kind === 'create' ? null : entry.review;
  const [product, setProduct] = useState<ReviewProductOption | null>(null);
  const [displayName, setName] = useState(review?.customerName ?? '');
  const [ratingText, setRating] = useState(review ? String(review.rating) : '');
  const [title, setTitle] = useState(review?.title ?? '');
  const [body, setBody] = useState(review?.body ?? '');
  const [reference, setReference] = useState(review?.offlineReference ?? '');
  const [verified, setVerified] = useState(review?.verifiedPurchase ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<{ payload: string; key: string } | null>(null);
  const normalizedRating = ratingText.replace(/[۰-۹٠-٩]/gu, digit => String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(digit) % 10)).replace(/[٫,]/gu, '.');
  const rating = Number(normalizedRating);
  const validRating = /^[1-5](?:\.\d)?$/u.test(normalizedRating) && rating <= 5;
  const isVerification = entry.kind === 'verify';
  const enabled = isVerification ? !verified || reference.trim().length > 0
    : Boolean((review || product) && validRating && displayName.trim() && body.trim().length >= 10);

  async function save(draft: boolean) {
    if (!enabled || busy) return;
    const input = { displayName, rating, title: title || null, body };
    const payload = JSON.stringify([entry.kind, input, product?.id, draft, reference.trim(), verified]);
    if (previous.current?.payload !== payload) previous.current = { payload, key: newReviewCommandKey(entry.kind) };
    const { key } = previous.current;
    setBusy(true); setError(null);
    try {
      if (entry.kind === 'create' && product) await createReview({ ...input, productId: product.id, draft }, key);
      if (entry.kind === 'edit') await editReview(entry.review.id, { ...input, expectedVersion: entry.review.version }, key);
      if (entry.kind === 'verify') await verifyReview(entry.review.id, { expectedVersion: entry.review.version, offlineReference: reference.trim() || null, verified }, key);
      onSaved();
    } catch (cause) { setError(reviewErrorText(cause)); } finally { setBusy(false); }
  }

  return <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="sm">
    <DialogTitle>{isVerification ? 'مدرک و تأیید خرید' : review ? 'ویرایش نظر' : 'ثبت نظر مشتری'}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ pt: 1 }}>
        {error && <Alert severity="error">{error}</Alert>}
        {isVerification ? <>
          <TextField label="ارجاع داخلی مدرک خرید" value={reference} onChange={event => { setReference(event.target.value); setVerified(false); }} disabled={busy}
            helperText="شماره یا شناسهٔ مدرک را وارد کنید. از درج اطلاعات تماس خودداری کنید."
            slotProps={{ htmlInput: { maxLength: 200 } }} />
          <FormControlLabel control={<Checkbox checked={verified} onChange={event => setVerified(event.target.checked)} disabled={busy} />}
            label="مدرک خرید این مشتری و کالا را بررسی و تأیید کرده‌ام" />
        </> : <>
          {review ? <Typography>{review.productName}</Typography> : <ReviewProductPicker value={product} onChange={setProduct} disabled={busy} />}
          <TextField label="نام نمایشی مشتری" value={displayName} onChange={event => setName(event.target.value)} disabled={busy} slotProps={{ htmlInput: { maxLength: 99 } }} />
          <TextField label="امتیاز از ۱ تا ۵" value={ratingText} onChange={event => setRating(event.target.value)} disabled={busy}
            error={ratingText !== '' && !validRating} helperText="حداکثر یک رقم اعشار"
            slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 5 } }} />
          <TextField label="عنوان (اختیاری)" value={title} onChange={event => setTitle(event.target.value)} disabled={busy} slotProps={{ htmlInput: { maxLength: 100 } }} />
          <TextField label="متن نظر" value={body} onChange={event => setBody(event.target.value)} disabled={busy} multiline minRows={3} slotProps={{ htmlInput: { maxLength: 2000 } }} />
          <Paper component="section" variant="outlined" sx={{ p: 2 }} aria-label="پیش‌نمایش نظر">
            <Typography variant="subtitle2">پیش‌نمایش نظر</Typography>
            {validRating && <Stack direction="row" gap={1}><Rating value={rating} precision={0.1} size="small" readOnly /><Typography>{rating.toLocaleString('fa-IR')} از ۵</Typography></Stack>}
            <Typography variant="caption">{displayName}</Typography>
            {title && <Typography fontWeight={700}>{title}</Typography>}
            <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body}</Typography>
          </Paper>
        </>}
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={onClose} disabled={busy}>انصراف</Button>
      {entry.kind === 'create' && <Button onClick={() => void save(true)} disabled={!enabled || busy}>ذخیرهٔ پیش‌نویس</Button>}
      <Button variant="contained" onClick={() => void save(false)} disabled={!enabled || busy}>{entry.kind === 'create' ? 'ثبت برای بررسی' : 'ذخیره'}</Button>
    </DialogActions>
  </Dialog>;
}
