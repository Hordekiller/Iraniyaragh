import { useEffect, useRef, useState } from 'react'
import type { CartResponse, PublicBundleCommit, PublicBundleOffer, PublicBundleOffersResponse, PublicBundlePreview, PublicBundlePreviewResponse } from '@iranyaragh/contracts'
import { AuthApiError } from '../../lib/auth/errors'
import { formatToman, toPersianDigits } from '../../lib/format'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'

const route = '/api/v1/cart/public-bundle'
const primary = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-700 px-4 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50'

/** Authenticated cart only. No offer is fabricated, cached across accounts or shown when disabled. */
export function PublicBundleOffers({ request, reload, enabled = true }: { request: AuthenticatedJsonRequest; reload: () => Promise<void>; enabled?: boolean }) {
  const [offers, setOffers] = useState<PublicBundleOffer[]>([])
  const [review, setReview] = useState<PublicBundlePreview | null>(null)
  const [command, setCommand] = useState<{ payload: PublicBundleCommit; key: string } | null>(null)
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const active = useRef(false)
  const mounted = useRef(false)
  const listed = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!enabled || listed.current) return
    let cancelled = false
    void request.forCurrentPrincipal()<PublicBundleOffersResponse['data']>(`${route}s`).then(response => {
      if (cancelled) return
      listed.current = true
      if (Array.isArray(response.data?.items)) setOffers(response.data.items)
    }).catch(() => {
      if (!cancelled) listed.current = true
    }) // A disabled or unreachable optional offer section must not block the cart.
    return () => { cancelled = true }
  }, [enabled, request])

  async function preview(offer: PublicBundleOffer) {
    if (!enabled || active.current || command) return
    active.current = true
    setBusy('preview')
    setReview(null)
    setError('')
    setDone(false)
    try {
      const response = await request.forCurrentPrincipal()<PublicBundlePreviewResponse['data']>(`${route}/preview`, {
        method: 'POST', json: { promotionId: offer.promotionId, expectedVersion: offer.promotionVersion },
      })
      if (mounted.current) setReview(response.data)
    } catch {
      if (mounted.current) setError('شرایط این بسته تغییر کرده است یا دیگر در دسترس نیست. دوباره قیمت و موجودی را بررسی کنید.')
    } finally {
      active.current = false
      if (mounted.current) setBusy(null)
    }
  }

  async function commit() {
    if (!enabled || active.current || !review) return
    const current = command ?? {
      payload: { promotionId: review.promotionId, expectedVersion: review.promotionVersion, previewKey: review.previewKey },
      key: `bundle-${crypto.randomUUID()}`,
    }
    active.current = true
    setCommand(current)
    setBusy('commit')
    setError('')
    try {
      await request.forCurrentPrincipal()<CartResponse['data']>(route, {
        method: 'POST', json: current.payload, headers: { 'Idempotency-Key': current.key },
      })
      if (!mounted.current) return
      setReview(null)
      setCommand(null)
      setDone(true)
      void reload().catch(() => undefined)
    } catch (failure) {
      if (!mounted.current) return
      if (failure instanceof AuthApiError && ['QUOTE_CHANGED', 'NOT_FOUND', 'SKU_NOT_FOUND', 'FORBIDDEN', 'IDEMPOTENCY_CONFLICT',
        'INSUFFICIENT_STOCK', 'CART_LINE_LIMIT_EXCEEDED', 'CART_QUANTITY_INVALID'].includes(failure.code)) {
        setCommand(null)
        setReview(null)
        setError('شرایط سبد یا بسته تغییر کرده است. برای افزودن، دوباره قیمت و موجودی را بررسی کنید.')
      } else {
        // The server may already have accepted it. Never generate a new key for a retry.
        setError('افزودن بسته هنوز تأیید نشده است. همان درخواست را دوباره ارسال کنید.')
      }
    } finally {
      active.current = false
      if (mounted.current) setBusy(null)
    }
  }

  if (!offers.length) return null
  return <section className="mt-5 rounded-2xl border border-brand-200 bg-brand-50 p-4 sm:p-6" aria-labelledby="public-bundle-heading">
    <h2 id="public-bundle-heading" className="text-lg font-black text-slate-950">بسته‌های خرید پیشنهادی</h2>
    <p className="mt-2 text-sm leading-6 text-slate-700">برای خرید مجموعه‌ای از کالاها، ابتدا قیمت و موجودی همین سبد را از فروشگاه بررسی کنید.</p>
    <ul className="mt-4 grid gap-3 sm:grid-cols-2">
      {offers.map(offer => <li key={offer.promotionId} className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="font-bold text-slate-950">{offer.name}</h3>
        <ul className="mt-2 space-y-1 text-sm text-slate-700">
          {offer.components.map(item => <li key={item.variantId}>{item.title}، {toPersianDigits(item.quantity)} عدد</li>)}
        </ul>
        <button type="button" className={`${primary} mt-3`} disabled={!enabled || Boolean(busy || command)}
          aria-label={`بررسی قیمت و موجودی بستهٔ ${offer.name}`} onClick={() => void preview(offer)}>
          {busy === 'preview' ? 'در حال بررسی…' : 'بررسی قیمت و موجودی'}
        </button>
      </li>)}
    </ul>
    {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-800">{error}</p>}
    {done && <p role="status" className="mt-3 text-sm font-semibold text-emerald-800">همهٔ اقلام بسته به سبد شما اضافه شدند.</p>}
    {review && <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold text-slate-950">بررسی نهایی سبد پس از افزودن بسته</h3>
      <ul aria-label="اقلام سبد پس از افزودن بسته" className="mt-3 divide-y divide-slate-200">
        {review.lines.map(line => <li key={line.variantId} className="py-2 text-sm">
          <p className="font-bold">{line.title} <bdi className="text-xs font-normal text-slate-600">{line.sku}</bdi></p>
          <p className="mt-1 text-slate-700">افزودن {toPersianDigits(line.addQuantity)}، تعداد نهایی {toPersianDigits(line.quantity)}، موجودی {toPersianDigits(line.available)}</p>
          <p className="mt-1 text-slate-700">قیمت عادی واحد {formatToman(line.unitPrice.amount)}</p>
        </li>)}
      </ul>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex flex-wrap justify-between gap-2"><dt>مبلغ فعلی کالاهای سبد</dt><dd>{formatToman(review.previousPayable.amount)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt>افزایش تخفیف همین بسته</dt><dd>{formatToman(review.addedBundleDiscount.amount)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2"><dt>کل تخفیف کالاها پس از افزودن</dt><dd>{formatToman(review.promotion.itemDiscount.amount)}</dd></div>
        <div className="flex flex-wrap justify-between gap-2 font-black"><dt>مبلغ نهایی کالاهای سبد (بدون ارسال)</dt><dd>{formatToman(review.promotion.payable.amount)}</dd></div>
      </dl>
      {review.promotion.couponError && <p role="status" className="mt-2 text-sm text-amber-800">{review.promotion.couponError.message}</p>}
      <button type="button" className={`${primary} mt-4`} disabled={!enabled || Boolean(busy)} onClick={() => void commit()}>
        {busy === 'commit' ? 'در حال افزودن…' : command ? 'ارسال دوباره همان درخواست' : 'افزودن همهٔ اقلام بسته به سبد'}
      </button>
    </div>}
  </section>
}
