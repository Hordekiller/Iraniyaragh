'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CartView, ShippingQuote } from '@iranyaragh/contracts'
import { checkoutPreviewTotal, checkoutQuoteBreakdown } from '../../lib/checkout-preview-total'
import { formatTimestamp, formatToman, toPersianDigits } from '../../lib/format'

const button = 'min-h-11 rounded-xl border border-slate-300 px-4 font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700'

function isCurrentProforma(cart: CartView, quote: ShippingQuote, currentCart: CartView, now = Date.now()) {
  return cart.id !== null && cart.id === currentCart.id && cart.version === currentCart.version &&
    quote.cartVersion === cart.version && Date.parse(quote.expiresAt) > now
}

export function PrintableProforma({ cart, quote, currentCart }: Readonly<{ cart: CartView; quote: ShippingQuote; currentCart: CartView }>) {
  const [open, setOpen] = useState(false)
  const [expired, setExpired] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const subtotal = cart.quote.subtotal.amount
  const { itemsDiscount, shippingDiscount } = checkoutQuoteBreakdown(quote)

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [open])

  function withCurrentQuote(next: () => void) {
    const current = isCurrentProforma(cart, quote, currentCart)
    setExpired(!current)
    if (current) next()
  }

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return <>
    <button ref={trigger} type="button" className="mt-4 min-h-11 w-full rounded-xl border border-white/40 px-4 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
      onClick={() => withCurrentQuote(() => setOpen(true))}>مشاهده پیش‌فاکتور</button>
    {expired && !open && <p role="alert" className="mt-2 text-sm text-amber-200">قیمت یا مهلت پیش‌نمایش تغییر کرده است. هزینهٔ ارسال را دوباره محاسبه کنید.</p>}
    {open && createPortal(<dialog id="checkout-proforma" ref={dialog} onClose={close} aria-labelledby="checkout-proforma-title"
      className="m-auto max-h-[90dvh] w-[min(48rem,calc(100%_-_2rem))] overflow-auto rounded-2xl bg-white p-6 text-slate-900 backdrop:bg-slate-950/60">
      <header className="mb-4">
        <p className="text-sm text-slate-700">ایرانی یراق</p>
        <h2 id="checkout-proforma-title" className="mt-1 text-xl font-black">پیش‌فاکتور سبد خرید</h2>
        <p className="mt-2 text-sm leading-7 text-slate-700">برآورد قیمت برای روش ارسال «{quote.title}». اعتبار پیش‌نمایش تا {formatTimestamp(quote.expiresAt)}.</p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead><tr className="border-b border-slate-300">
            <th scope="col" className="p-2 text-start">کالا</th>
            <th scope="col" className="p-2 text-start">تعداد</th>
            <th scope="col" className="p-2 text-start">قیمت واحد</th>
            <th scope="col" className="p-2 text-start">جمع</th>
          </tr></thead>
          <tbody>{cart.lines.map(line => <tr className="border-b border-slate-200" key={line.variantId}>
            <th scope="row" className="p-2 text-start font-medium">{line.title}<small className="block"><bdi>{line.sku}</bdi></small></th>
            <td className="p-2">{toPersianDigits(line.quantity)}</td>
            <td className="p-2 whitespace-nowrap">{formatToman(line.unitPrice.amount)}</td>
            <td className="p-2 whitespace-nowrap">{formatToman(line.lineTotal.amount)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between gap-4"><dt>جمع کالاها</dt><dd>{formatToman(subtotal)}</dd></div>
        <div className="flex justify-between gap-4"><dt>هزینهٔ ارسال</dt><dd>{formatToman(quote.amount.amount)}</dd></div>
        {itemsDiscount > 0n && <div className="flex justify-between gap-4"><dt>تخفیف کالا</dt><dd>− {formatToman(itemsDiscount.toString())}</dd></div>}
        {shippingDiscount > 0n && <div className="flex justify-between gap-4"><dt>تخفیف ارسال</dt><dd>− {formatToman(shippingDiscount.toString())}</dd></div>}
        <div className="flex justify-between gap-4 border-t border-slate-300 pt-2 font-black"><dt>برآورد مبلغ قابل پرداخت</dt><dd>{formatToman(checkoutPreviewTotal(cart, quote))}</dd></div>
      </dl>
      <p className="mt-4 text-xs leading-6 text-slate-700">ثبت و پرداخت سفارش در فرایند تکمیل خرید انجام می‌شود.</p>
      {expired && <p role="alert" className="mt-3 text-sm text-red-800">پیش‌نمایش منقضی شده است. دوباره قیمت و هزینهٔ ارسال را دریافت کنید.</p>}
      <div className="mt-5 flex flex-wrap gap-2 print:hidden">
        <button type="button" className={button} onClick={() => withCurrentQuote(() => window.print())}>چاپ یا ذخیرهٔ PDF</button>
        <button type="button" className={button} onClick={() => dialog.current?.close()}>بستن</button>
      </div>
    </dialog>, document.body)}
  </>
}
