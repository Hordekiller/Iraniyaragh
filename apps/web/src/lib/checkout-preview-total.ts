import type { CartView, ShippingQuote } from '@iranyaragh/contracts'

export function checkoutPreviewTotal(cart: CartView, quote: ShippingQuote) {
  return (BigInt(cart.quote.subtotal.amount) + BigInt(quote.amount.amount) - BigInt(quote.promotionDiscount?.amount ?? '0')).toString()
}

export function checkoutQuoteBreakdown(quote: ShippingQuote) {
  const shippingDiscount = BigInt(quote.shippingDiscount?.amount ?? '0')
  return {
    shippingDiscount,
    itemsDiscount: BigInt(quote.promotionDiscount?.amount ?? '0') - shippingDiscount,
    netShipping: BigInt(quote.amount.amount) - shippingDiscount,
  }
}
