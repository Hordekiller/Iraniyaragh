export const APP_PAYMENT_RETURN_PATH = '/app/payment-return'

export function safePaymentOrderId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value) ? value : null
}

export function appPaymentReturnHref(value: unknown): string | null {
  const id = safePaymentOrderId(value)
  return id === null ? null : APP_PAYMENT_RETURN_PATH + '?order=' + encodeURIComponent(id)
}
