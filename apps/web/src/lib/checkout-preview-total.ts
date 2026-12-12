import type { CartView, ShippingQuote } from '@iranyaragh/contracts'

export function checkoutPreviewTotal(cart: CartView, quote: ShippingQuote) {
  return (BigInt(cart.quote.subtotal.amount) + BigInt(quote.amount.amount) - BigInt(quote.promotionDiscount?.amount ?? '0')).toString()
}
