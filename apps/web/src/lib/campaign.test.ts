import { describe, expect, it } from 'vitest'
import type { PublicPromotion } from '@iranyaragh/contracts'
import { campaignBadgeFor, shippingNoticeFor } from './campaign'

const promo = (o: Partial<PublicPromotion>): PublicPromotion => ({
  id: 'p', name: 'جشنواره', badgeText: null, kind: 'PERCENTAGE', percentBp: 1000, amount: null,
  startsAt: null, endsAt: null, scheduled: false, scope: { all: true, exceptProductIds: [] }, ...o,
})
const product = { id: 'prod-1' }

describe('campaignBadgeFor', () => {
  it('returns nothing without campaigns', () => {
    expect(campaignBadgeFor(product, [])).toBeNull()
  })
  it('uses the administrator text and never invents a percentage', () => {
    expect(campaignBadgeFor(product, [promo({ badgeText: 'پیشنهاد ویژه' })])).toEqual({ label: 'پیشنهاد ویژه', scheduled: false })
    expect(campaignBadgeFor(product, [promo({})])?.label).toBe('جشنواره')
  })
  it('matches only products the server resolved into scope, and honours store-wide exclusions', () => {
    expect(campaignBadgeFor(product, [promo({ scope: { all: false, productIds: ['prod-1', 'x'] } })])).not.toBeNull()
    expect(campaignBadgeFor(product, [promo({ scope: { all: false, productIds: ['other'] } })])).toBeNull()
    expect(campaignBadgeFor(product, [promo({ scope: { all: true, exceptProductIds: ['prod-1'] } })])).toBeNull()
    expect(campaignBadgeFor(product, [promo({ scope: { all: true, exceptProductIds: ['other'] } })])).not.toBeNull()
  })
  it('prefers a live campaign over an upcoming one and labels scheduled ones', () => {
    expect(campaignBadgeFor(product, [promo({ id: 'a', scheduled: true, name: 'بعدی' }), promo({ id: 'b', name: 'اکنون' })])?.label).toBe('اکنون')
    expect(campaignBadgeFor(product, [promo({ scheduled: true, name: 'بعدی' })])).toEqual({ label: 'به‌زودی: بعدی', scheduled: true })
  })
})

describe('shippingNoticeFor', () => {
  const shipping = (amount: string, cities = ['تهران', 'کرج']) => promo({
    kind: 'FREE_SHIPPING', shippingNotice: { cities, minimumOrder: { amount, currency: 'IRR' } },
  })

  it('states the exact over-20-million-toman condition, not an item discount', () => {
    const item = shipping('200000001')
    expect(shippingNoticeFor([item])).toEqual({ title: 'ارسال رایگان به تهران و کرج', condition: 'خرید بالای ۲۰ میلیون تومان' })
    expect(campaignBadgeFor(product, [item])).toBeNull()
    expect(campaignBadgeFor(product, [item, promo({ name: 'جشنواره کالا' })])?.label).toBe('جشنواره کالا')
  })

  it('preserves an inclusive or fractional threshold and never infers missing conditions', () => {
    expect(shippingNoticeFor([shipping('200000000', [])])).toEqual({ title: 'ارسال رایگان سراسر کشور', condition: 'خرید از ۲۰ میلیون تومان' })
    expect(shippingNoticeFor([shipping('1005')])?.condition).toBe('خرید از ۱۰۰٫۵ تومان')
    expect(shippingNoticeFor([shipping('n/a'), promo({ kind: 'FREE_SHIPPING' })])).toBeNull()
  })
})
