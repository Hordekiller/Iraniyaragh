import type { CartView, ShippingQuote } from '@iranyaragh/contracts'

/** A preview is usable only for the current cart and until its server-issued expiry. */
export function isCurrentCheckoutQuote(cart: CartView, quote: ShippingQuote, currentCart: CartView, now: number) {
  return cart.id !== null && cart.id === currentCart.id && cart.version === currentCart.version &&
    quote.cartVersion === cart.version && Date.parse(quote.expiresAt) > now
}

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
