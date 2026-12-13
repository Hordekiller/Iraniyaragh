'use client'

import { useContext, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { parseSkuQuantityList, type CartResponse, type TradeQuickOrderCommit, type TradeQuickOrderInput, type TradeQuickOrderPreviewResponse } from '@iranyaragh/contracts'
import { formatToman, toPersianDigits } from '../../lib/format'
import { AuthApiError } from '../../lib/auth/errors'
import { ROUTES } from '../../lib/routes'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'
import { CartContext } from '../../state/cart-context'

const route = '/api/v1/cart/trade-quick-order'
const primaryAction = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-950 px-4 text-sm font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 disabled:opacity-50'
const stateLabels = {
  READY: 'آمادهٔ افزودن',
  SKU_UNAVAILABLE: 'کد نامعتبر یا غیرقابل فروش',
  INSUFFICIENT_STOCK: 'موجودی کافی نیست',
  CART_QUANTITY_LIMIT: 'فراتر از ظرفیت سبد',
}

export function TradeQuickOrder({ request }: { request: AuthenticatedJsonRequest }) {
  const cart = useContext(CartContext)
  const [raw, setRaw] = useState('')
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [review, setReview] = useState<{
    lines: TradeQuickOrderInput['lines']; result: TradeQuickOrderPreviewResponse['data']
  } | null>(null)
  const [command, setCommand] = useState<{ key: string; payload: TradeQuickOrderCommit } | null>(null)
  const active = useRef(false)

  async function preview(event: FormEvent) {
    event.preventDefault()
    if (active.current || command) return
    const lines = parseSkuQuantityList(raw)
    setError('')
    setDone(false)
    setReview(null)
    if (!lines) {
      setError('در هر خط یک کد SKU و تعداد صحیح را با فاصله وارد کنید. سبد حداکثر ۱۰۰ ردیف دارد.')
      return
    }
    active.current = true
    setBusy('preview')
    try {
      const response = await request.forCurrentPrincipal()<TradeQuickOrderPreviewResponse['data']>(`${route}/preview`, {
        method: 'POST', json: { lines },
      })
      setReview({ lines, result: response.data })
    } catch (failure) {
      if (failure instanceof AuthApiError && failure.code === 'FORBIDDEN') setError('این خرید به حساب همکاری تأییدشده نیاز دارد.')
      else setError('بررسی اقلام انجام نشد. کدهای تکراری و وضعیت سبد را بررسی کنید و دوباره تلاش کنید.')
    } finally {
      active.current = false
      setBusy(null)
    }
  }

  async function commit() {
    if (active.current || !review?.result.previewKey) return
    const current = command ?? {
      payload: { lines: review.lines, previewKey: review.result.previewKey },
      key: `trade-quick-${crypto.randomUUID()}`,
    }
    setCommand(current)
    active.current = true
    setBusy('commit')
    setError('')
    try {
      await request.forCurrentPrincipal()<CartResponse['data']>(route, {
        method: 'POST', json: current.payload, headers: { 'Idempotency-Key': current.key },
      })
      setCommand(null)
      setDone(true)
      setReview(null)
      setRaw('')
      if (cart) void cart.reload().catch(() => undefined)
    } catch (failure) {
      if (failure instanceof AuthApiError && (failure.code === 'QUOTE_CHANGED' || failure.code === 'FORBIDDEN')) {
        setCommand(null)
        setReview(null)
        setError(failure.code === 'FORBIDDEN'
          ? 'دسترسی خرید همکاری برای این حساب تأیید نشد.'
          : 'شرایط سبد تغییر کرده است. قیمت و موجودی را دوباره بررسی کنید.')
      } else {
        setError('افزودن اقلام هنوز تأیید نشده است. همان درخواست را دوباره ارسال کنید.')
      }
    } finally {
      active.current = false
      setBusy(null)
    }
  }

  return <section className="mt-5 rounded-2xl border border-slate-200 p-4 sm:p-6" aria-labelledby="trade-quick-heading">
    <h2 id="trade-quick-heading" className="text-lg font-extrabold text-slate-950">خرید سریع با کد کالا</h2>
    <form onSubmit={event => void preview(event)} className="mt-4 space-y-3">
      <label className="block text-sm font-bold text-slate-800" htmlFor="trade-quick-skus">کد کالا و تعداد</label>
      <p id="trade-quick-sku-help" className="text-xs leading-6 text-slate-700">کد SKU و تعداد را در هر خط با یک فاصله جدا کنید.</p>
      <textarea id="trade-quick-skus" aria-describedby="trade-quick-sku-help" rows={4} maxLength={16000}
        dir="auto" required disabled={Boolean(busy || command)} value={raw}
        onChange={event => { setRaw(event.target.value); setReview(null); setError(''); setDone(false) }}
        className="block w-full resize-y rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-2 focus:outline-orange-700" />
      <button type="submit" className={primaryAction} disabled={Boolean(busy || command) || !raw.trim()}>
        {busy === 'preview' ? 'در حال بررسی…' : 'بررسی قیمت و موجودی'}
      </button>
    </form>
    {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-800">{error}</p>}
    {done && <p role="status" className="mt-3 text-sm text-emerald-800">
      همهٔ اقلام به سبد افزوده شدند. <Link to={ROUTES.cart} className="font-bold underline">مشاهدهٔ سبد</Link>
    </p>}
    {review && <div className="mt-4 space-y-4">
      <ul aria-label="نتیجهٔ بررسی اقلام" className="divide-y divide-slate-200 rounded-xl border border-slate-200">
        {review.result.lines.map(line => <li key={line.sku} className="p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <bdi className="min-w-0 break-all font-bold">{line.sku}</bdi>
            <span className={line.status === 'READY' ? 'font-semibold text-emerald-800' : 'font-semibold text-red-800'}>{stateLabels[line.status]}</span>
          </div>
          <dl className="mt-2 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
            <div><dt className="text-slate-700">درخواست / قابل افزودن</dt>
              <dd>{toPersianDigits(line.quantity)} / {line.available === null ? 'در دسترس نیست' : toPersianDigits(line.available)}</dd></div>
            <div><dt className="text-slate-700">قیمت عادی واحد</dt><dd>{line.unitPrice ? formatToman(line.unitPrice.amount) : 'در دسترس نیست'}</dd></div>
            <div><dt className="text-slate-700">مبلغ ردیف در سبد پس از افزودن</dt>
              <dd>{line.projectedLineTotal ? formatToman(line.projectedLineTotal.amount) : 'در دسترس نیست'}</dd></div>
          </dl>
        </li>)}
      </ul>
      {review.result.cartPayable && <p className="text-sm font-bold text-slate-900">مبلغ کالاهای سبد پس از افزودن {formatToman(review.result.cartPayable.amount)}</p>}
      {review.result.previewKey
        ? <button type="button" className={primaryAction} disabled={Boolean(busy)} onClick={() => void commit()}>
            {busy === 'commit' ? 'در حال افزودن…' : command ? 'ارسال دوباره همان درخواست' : 'افزودن همه به سبد'}
          </button>
        : <p className="text-sm leading-6 text-slate-700">اقلام مشخص‌شده را اصلاح کنید و دوباره قیمت و موجودی را بررسی کنید.</p>}
    </div>}
  </section>
}
