/**
 * Inactive V2 quote presentation candidate. This is deliberately not used by
 * v1 checkout. Only a future supported V2 transport may supply the explicit
 * server capability and the exact requested address/capability snapshot.
 * A vetted immutable notice registry is required; none is shipped here.
 */
import {
  isShippingQuoteV2, SHIPPING_QUOTE_CONTRACT_VERSION, SHIPPING_NOTICE_FORMAT_VERSION,
  type CheckoutAddressV2, type ShippingNoticeV2, type ShippingQuoteV2,
} from '../../../../packages/contracts/src/shipping-quote-v2'
import type { Money } from '../../../../packages/contracts/src/index'

type CartContext = { id: string | null; version: number; subtotal: Money }
type CheckoutContext = { cart: CartContext; address: CheckoutAddressV2 }
type ApprovedNotice = Pick<ShippingQuoteV2, 'pricingMode' | 'customerCommitment' | 'notice'>
type CustomerPresentationKind = 'ESTIMATED' | 'FIXED' | 'FREE_GUARANTEED' | 'PICKUP'

export type ShippingQuotePresentationV2 = {
  quoteId: string
  kind: CustomerPresentationKind
  shippingLabelFa: string
  customerExplanationFa: string
  amounts: {
    grossShipping: Money
    shippingDiscount: Money
    itemDiscount: Money
    customerShipping: Money
    payable: Money
  }
  notice: ShippingNoticeV2
  /** Quote notice only, never extra-charge approval. An actual interaction remains required. */
  noticeAcknowledgementRequired: boolean
}

type PresentationInput = {
  /** Must originate in an agreed server capability advertisement, not a client constant. */
  serverCapability: unknown
  /** Capability actually sent with the request, not an assumed default. */
  requestedCapability: unknown
  /** Address bound to this specific successful response, never the mutable form. */
  preview: CheckoutContext & { shipping: readonly unknown[] }
  current: CheckoutContext
  selectedQuoteId: string
  nowMs: number
  /** Exact previously reviewed policy copy and digest for this mode/commitment, or none. */
  approvedNotice: ApprovedNotice | null
}

function recordWithKeys(raw: unknown, keys: readonly string[]): raw is Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const proto = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return false
  const own = Reflect.ownKeys(raw)
  return own.length === keys.length && keys.every(key => {
    const desc = Object.getOwnPropertyDescriptor(raw, key)
    return !!desc?.enumerable && 'value' in desc && desc.value !== undefined
  })
}

function supportedCapability(raw: unknown): boolean {
  return recordWithKeys(raw, ['quoteContractVersion', 'noticeFormatVersion']) &&
    raw.quoteContractVersion === SHIPPING_QUOTE_CONTRACT_VERSION &&
    raw.noticeFormatVersion === SHIPPING_NOTICE_FORMAT_VERSION
}

function canonicalText(raw: unknown, max: number): raw is string {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= max && raw === raw.trim() &&
    !Array.from(raw).some(char => {
      const code = char.codePointAt(0)!
      return code < 32 || code === 127
    })
}

function canonicalAddress(raw: unknown): raw is CheckoutAddressV2 {
  return recordWithKeys(raw, ['provinceCode', 'city', 'address', 'postalCode', 'recipient', 'mobile', 'destination']) &&
    recordWithKeys(raw.destination, ['version', 'provinceId', 'cityId']) &&
    canonicalText(raw.provinceCode, 32) && /^[A-Z0-9_-]+$/u.test(raw.provinceCode) &&
    canonicalText(raw.city, 100) && canonicalText(raw.address, 500) && canonicalText(raw.recipient, 120) &&
    typeof raw.postalCode === 'string' && /^[0-9]{10}$/u.test(raw.postalCode) && raw.postalCode !== '0000000000' &&
    typeof raw.mobile === 'string' && /^\+989[0-9]{9}$/u.test(raw.mobile) &&
    typeof raw.destination.version === 'number' && Number.isSafeInteger(raw.destination.version) && raw.destination.version > 0 &&
    typeof raw.destination.provinceId === 'string' && /^[A-Za-z0-9_-]{1,40}$/u.test(raw.destination.provinceId) &&
    typeof raw.destination.cityId === 'string' && /^[A-Za-z0-9_-]{1,40}$/u.test(raw.destination.cityId)
}

function sameAddress(left: unknown, right: unknown): boolean {
  if (!canonicalAddress(left) || !canonicalAddress(right)) return false
  return left.provinceCode === right.provinceCode && left.city === right.city &&
    left.address === right.address && left.recipient === right.recipient &&
    left.postalCode === right.postalCode && left.mobile === right.mobile &&
    left.destination.version === right.destination.version &&
    left.destination.provinceId === right.destination.provinceId &&
    left.destination.cityId === right.destination.cityId
}

function sameCart(left: CartContext, right: CartContext): boolean {
  return canonicalText(left.id, 191) && left.id === right.id &&
    Number.isSafeInteger(left.version) && left.version > 0 && left.version === right.version &&
    recordWithKeys(left.subtotal, ['amount', 'currency']) && recordWithKeys(right.subtotal, ['amount', 'currency']) &&
    left.subtotal.currency === 'IRR' && right.subtotal.currency === left.subtotal.currency &&
    left.subtotal.amount === right.subtotal.amount
}

function exactApprovedNotice(quote: ShippingQuoteV2, approved: ApprovedNotice | null): boolean {
  if (!approved || approved.pricingMode !== quote.pricingMode ||
      approved.customerCommitment !== quote.customerCommitment) return false
  const keys = ['policyRevision', 'policySha256', 'locale', 'title', 'body', 'ackRequired', 'purpose'] as const
  const expected: unknown = approved.notice
  return recordWithKeys(expected, keys) && keys.every(key => quote.notice[key] === expected[key])
}

const copy: Record<CustomerPresentationKind, { shippingLabelFa: string; customerExplanationFa: string }> = {
  ESTIMATED: {
    shippingLabelFa: 'برآورد هزینه ارسال',
    customerExplanationFa: 'این مبلغ برآورد است؛ تأیید اطلاعیه به‌معنای پذیرش یا پرداخت هزینه اضافی نیست.',
  },
  FIXED: {
    shippingLabelFa: 'تعرفه ثابت ارسال در برآورد معتبر',
    customerExplanationFa: 'تعرفه ثابت این برآورد را تا پایان اعتبار آن بررسی کنید.',
  },
  FREE_GUARANTEED: {
    shippingLabelFa: 'ارسال رایگان تضمین‌شده برای مشتری',
    customerExplanationFa: 'سهم مشتری از هزینه ارسال این برآورد صفر است.',
  },
  PICKUP: {
    shippingLabelFa: 'تحویل حضوری؛ بدون ارسال',
    customerExplanationFa: 'هزینه ارسال برای تحویل حضوری دریافت نمی‌شود.',
  },
}

/**
 * Pure fail-closed display adapter. No network, no quote request, no
 * side effects, no pricing, no order submission, no acknowledgement.
 * Validates exact server amounts against subtotal but never creates a new amount.
 * The server remains responsible for ownership, address, policy, expiry,
 * reconciliation and payment; this is only a UI staleness guard.
 */
export function presentShippingQuoteV2(input: PresentationInput): ShippingQuotePresentationV2 | null {
  if (!supportedCapability(input.serverCapability) || !supportedCapability(input.requestedCapability) ||
      !sameCart(input.preview.cart, input.current.cart) || !sameAddress(input.preview.address, input.current.address) ||
      !Number.isSafeInteger(input.nowMs) || input.nowMs <= 0 ||
      !Array.isArray(input.preview.shipping) || input.preview.shipping.length === 0) return null

  const seen = new Set<string>()
  let selected: ShippingQuoteV2 | null = null
  for (const candidate of input.preview.shipping) {
    if (!isShippingQuoteV2(candidate, input.preview.cart.subtotal) ||
        candidate.cartVersion !== input.current.cart.version || seen.has(candidate.quoteId)) return null
    seen.add(candidate.quoteId)
    if (candidate.quoteId === input.selectedQuoteId) selected = candidate
  }
  if (!selected || Date.parse(selected.expiresAt) <= input.nowMs ||
      !exactApprovedNotice(selected, input.approvedNotice)) return null

  const kind = selected.customerCommitment === 'FREE_GUARANTEED' ? 'FREE_GUARANTEED'
    : selected.pricingMode === 'PICKUP' ? 'PICKUP'
      : selected.pricingMode === 'ESTIMATED' ? 'ESTIMATED' : 'FIXED'
  return {
    quoteId: selected.quoteId,
    kind,
    ...copy[kind],
    amounts: {
      grossShipping: { ...selected.amount }, shippingDiscount: { ...selected.shippingDiscount },
      itemDiscount: { ...selected.itemDiscount }, customerShipping: { ...selected.netShippingAmount },
      payable: { ...selected.payableAmount },
    },
    notice: { ...selected.notice },
    noticeAcknowledgementRequired: selected.notice.ackRequired,
  }
}
