import { describe, expect, it } from 'vitest'
import type { ShippingQuoteV2 } from '../../../../packages/contracts/src/shipping-quote-v2'
import { presentShippingQuoteV2 } from './shipping-quote-v2-presentation'

const money = (amount: string) => ({ amount, currency: 'IRR' as const })
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 }
const address = {
  provinceCode: 'P', city: 'نمونه', address: 'نشانی آزمایشی',
  postalCode: '1234567890', recipient: 'نمونه', mobile: '+989121234567',
  destination: { version: 1, provinceId: 'p', cityId: 'c' },
}
const cart = { id: 'cart-a', version: 4, subtotal: money('1000') }
const expiry = 1767225600000
const quote: ShippingQuoteV2 = {
  quoteId: 'q', method: 'post', title: 'نمونه آزمایشی',
  amount: money('200'), promotionDiscount: money('150'), shippingDiscount: money('50'),
  netShippingAmount: money('150'), itemDiscount: money('100'), payableAmount: money('1050'),
  policyRevision: 'test-method', pricePolicyRevision: 'test-price',
  cartVersion: 4, expiresAt: '2026-01-01T00:00:00.000Z', contractVersion: 2,
  pricingMode: 'ESTIMATED', customerCommitment: 'STANDARD',
  notice: { policyRevision: 'fixture-only', policySha256: 'a'.repeat(64), locale: 'fa-IR',
    title: 'اطلاعیه آزمایشی', body: 'متن آزمایشی و غیرعملیاتی', ackRequired: true, purpose: 'QUOTE_NOTICE_ONLY' },
}
const approved = ({ pricingMode, customerCommitment, notice }: ShippingQuoteV2) => ({ pricingMode, customerCommitment, notice })
const input = (q = quote) => ({
  serverCapability: capability, requestedCapability: capability,
  preview: { cart, address, shipping: [q] as unknown[] },
  current: { cart, address }, selectedQuoteId: q.quoteId, nowMs: expiry - 1,
  approvedNotice: approved(q),
})
describe('inactive V2 shipping quote presenter', () => {
  it('requires server and request capability, valid wire amounts and reviewed copy', () => {
    const original = input()
    expect(presentShippingQuoteV2(original)?.amounts).toEqual({
      grossShipping: quote.amount, shippingDiscount: quote.shippingDiscount, itemDiscount: quote.itemDiscount,
      customerShipping: quote.netShippingAmount, payable: quote.payableAmount,
    })
    expect(presentShippingQuoteV2(original)?.kind).toBe('ESTIMATED')
    expect(presentShippingQuoteV2(original)?.noticeAcknowledgementRequired).toBe(true)
    expect(presentShippingQuoteV2(original)?.customerExplanationFa).toContain('به‌معنای پذیرش یا پرداخت هزینه اضافی نیست')
    for (const bad of [null, undefined, {}, { quoteContractVersion: 1, noticeFormatVersion: 1 }, { ...capability, extra: true },
      { ...capability, noticeFormatVersion: '1' }]) {
      expect(presentShippingQuoteV2({ ...original, serverCapability: bad })).toBeNull()
      expect(presentShippingQuoteV2({ ...original, requestedCapability: bad })).toBeNull()
    }
    expect(presentShippingQuoteV2({ ...original, approvedNotice: null })).toBeNull()
    expect(presentShippingQuoteV2({ ...original, approvedNotice: { ...approved(quote), notice: { ...quote.notice, body: 'دیگر' } } })).toBeNull()
    expect(presentShippingQuoteV2({ ...original, approvedNotice: { ...approved(quote), notice: { ...quote.notice, policySha256: 'b'.repeat(64) } } })).toBeNull()
  })

  it('fails closed on an unknown or duplicate quote, malformed fields and mixed legacy preview', () => {
    const original = input()
    for (const shipping of [[], [quote, quote], [quote, {}], [{ ...quote, amount: money('201') }],
      [{ ...quote, amount: { amount: '0200', currency: 'IRR' } }], [{ ...quote, payableAmount: money('1000') }],
      [{ ...quote, contractVersion: 1 }], [{ ...quote, notice: { ...quote.notice, ackRequired: false } }],
      [{ ...quote, netShippingAmount: money('0') }],
      [{ ...quote, expiresAt: '2026-01-01T00:00:00Z' }]]) {
      expect(presentShippingQuoteV2({ ...original, preview: { ...original.preview, shipping } })).toBeNull()
    }
    expect(presentShippingQuoteV2({ ...original, selectedQuoteId: 'not-in-preview' })).toBeNull()
  })

  it('binds the exact current cart, subtotal, geography and normalized address; rejects the expiry boundary', () => {
    const original = input()
    for (const changed of ['cart-b', null]) {
      const changedCart = { ...cart, id: changed }
      expect(presentShippingQuoteV2({ ...original, current: { ...original.current, cart: changedCart } })).toBeNull()
    }
    for (const changedCart of [{ ...cart, version: 5 }, { ...cart, subtotal: money('999') }]) {
      expect(presentShippingQuoteV2({ ...original, current: { ...original.current, cart: changedCart } })).toBeNull()
    }
    for (const changedAddress of [{ ...address, recipient: 'دیگر' }, { ...address, mobile: '+989111234567' },
      { ...address, postalCode: '1234567891' }, { ...address, city: 'شهر دیگر' }, { ...address, address: 'نشانی جدید' },
      { ...address, destination: { ...address.destination, version: 2 } },
      { ...address, destination: { ...address.destination, cityId: 'other' } }]) {
      expect(presentShippingQuoteV2({ ...original, current: { cart, address: changedAddress } })).toBeNull()
    }
    expect(presentShippingQuoteV2({ ...original, nowMs: expiry })).toBeNull()
    expect(presentShippingQuoteV2({ ...original, nowMs: NaN })).toBeNull()
  })

  it('distinguishes fixed, guaranteed-free and pickup without deriving money or treating zero as a policy', () => {
    const fixed: ShippingQuoteV2 = { ...quote, pricingMode: 'FIXED', notice: { ...quote.notice, ackRequired: false } }
    expect(presentShippingQuoteV2(input(fixed))?.kind).toBe('FIXED')
    const free: ShippingQuoteV2 = { ...quote, customerCommitment: 'FREE_GUARANTEED', shippingDiscount: money('200'),
      promotionDiscount: money('300'), netShippingAmount: money('0'), payableAmount: money('900') }
    expect(presentShippingQuoteV2(input(free))?.kind).toBe('FREE_GUARANTEED')
    expect(presentShippingQuoteV2(input(free))?.amounts.customerShipping).toEqual(money('0'))
    expect(presentShippingQuoteV2(input({ ...free, customerCommitment: 'STANDARD' }))).toBeNull()
    const pickup: ShippingQuoteV2 = { ...quote, pricingMode: 'PICKUP', customerCommitment: 'NO_SHIPMENT',
      amount: money('0'), shippingDiscount: money('0'), promotionDiscount: money('100'),
      netShippingAmount: money('0'), payableAmount: money('900'), notice: { ...quote.notice, ackRequired: false } }
    expect(presentShippingQuoteV2(input(pickup))?.kind).toBe('PICKUP')
    expect(presentShippingQuoteV2(input({ ...pickup, pricingMode: 'FIXED' }))).toBeNull()
  })
})
