import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ShippingQuote } from '@iranyaragh/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CART } from '../../test/commerce'
import { PrintableProforma } from './PrintableProforma'

const quote: ShippingQuote = {
  quoteId: 'verified-quote', method: 'post', title: 'پست',
  amount: { amount: '700000', currency: 'IRR' },
  promotionDiscount: { amount: '1000000', currency: 'IRR' },
  shippingDiscount: { amount: '700000', currency: 'IRR' },
  policyRevision: 'delivery-v1', pricePolicyRevision: CART.quote.pricePolicyRevision,
  cartVersion: CART.version, expiresAt: '2099-01-01T00:00:00Z',
}

describe('PrintableProforma', () => {
  const dialog = HTMLDialogElement.prototype
  const methods = Object.getOwnPropertyDescriptors(dialog)
  beforeEach(() => {
    Object.defineProperties(dialog, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
      close: { configurable: true, value(this: HTMLDialogElement) {
        this.open = false
        this.dispatchEvent(new Event('close'))
      } },
    })
  })
  afterEach(() => {
    for (const method of ['showModal', 'close'] as const) {
      if (methods[method]) Object.defineProperty(dialog, method, methods[method])
      else Reflect.deleteProperty(dialog, method)
    }
    vi.restoreAllMocks()
  })

  it('prints the selected server quote with the shipping and discount totals', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    render(<PrintableProforma cart={CART} currentCart={CART} quote={quote} />)
    fireEvent.click(screen.getByRole('button', { name: 'مشاهده پیش‌فاکتور' }))
    const dialog = within(screen.getByRole('dialog', { name: 'پیش‌فاکتور سبد خرید' }))
    expect(dialog.getByText('دریل رونیکس ۲۲۱۰')).toBeInTheDocument()
    expect(dialog.getByText('۵٬۶۷۰٬۰۰۰ تومان')).toBeInTheDocument()
    expect(dialog.getByText('تخفیف ارسال').nextElementSibling).toHaveTextContent('۷۰٬۰۰۰ تومان')
    expect(dialog.getByText('تخفیف کالا').nextElementSibling).toHaveTextContent('۳۰٬۰۰۰ تومان')
    fireEvent.click(dialog.getByRole('button', { name: 'چاپ یا ذخیرهٔ PDF' }))
    expect(print).toHaveBeenCalledOnce()
    fireEvent.click(dialog.getByRole('button', { name: 'بستن' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('rejects changed carts and quotes that expire after the modal opens', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined)
    const preview = render(<PrintableProforma cart={CART} currentCart={{ ...CART, version: CART.version + 1 }} quote={quote} />)
    fireEvent.click(screen.getByRole('button', { name: 'مشاهده پیش‌فاکتور' }))
    expect(screen.getByRole('alert')).toHaveTextContent('هزینهٔ ارسال را دوباره محاسبه کنید')
    preview.rerender(<PrintableProforma cart={CART} currentCart={CART} quote={quote} />)
    fireEvent.click(screen.getByRole('button', { name: 'مشاهده پیش‌فاکتور' }))
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(quote.expiresAt))
    fireEvent.click(screen.getByRole('button', { name: 'چاپ یا ذخیرهٔ PDF' }))
    expect(screen.getByRole('alert')).toHaveTextContent('پیش‌نمایش منقضی شده است')
    expect(print).not.toHaveBeenCalled()
  })
})
