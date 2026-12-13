import type { PublicPromotion } from '@iranyaragh/contracts'
import type { CatalogProduct } from '../services/catalog/types'
import { formatToman, toPersianDigits } from './format'
import { RIALS_PER_TOMAN } from './money'

export type CampaignBadge = { label: string; scheduled: boolean }

/**
 * Truthful campaign label for a product card. Scope (brand, category tree, SKU, exclusions) is resolved by the
 * server against the live catalog, so the card only checks membership. No price or percentage is invented:
 * the label is the administrator's own text. Eligibility at checkout is still decided by the server.
 */
export function campaignBadgeFor(
  product: Pick<CatalogProduct, 'id'>,
  promotions: readonly PublicPromotion[],
): CampaignBadge | null {
  const matches = promotions.filter((promo) =>
    promo.kind !== 'FREE_SHIPPING' && (promo.scope.all ? !promo.scope.exceptProductIds.includes(product.id) : promo.scope.productIds.includes(product.id)),
  )
  const live = matches.find((p) => !p.scheduled && p.kind !== 'TIERED_UNIT_PRICE')
  if (live) return { label: live.badgeText ?? live.name, scheduled: false }
  if (matches.some(p => p.kind === 'TIERED_UNIT_PRICE' && !p.scheduled)) return { label: 'خرید تعدادی', scheduled: false }
  const upcoming = matches.find((p) => p.scheduled)
  return upcoming ? { label: `به‌زودی: ${upcoming.badgeText ?? upcoming.name}`, scheduled: true } : null
}

/** Format the exact inclusive rial floor, including the operator's +1-rial "over" convention. */
export function shippingNoticeFor(promotions: readonly PublicPromotion[]) {
  const match = promotions.find(item => item.kind === 'FREE_SHIPPING' && !item.scheduled && item.shippingNotice)?.shippingNotice
  if (!match || !/^[1-9]\d*$/.test(match.minimumOrder.amount)) return null
  const rial = BigInt(match.minimumOrder.amount)
  const strict = rial > 1n && rial % BigInt(RIALS_PER_TOMAN) === 1n
  const floor = strict ? rial - 1n : rial
  const millionToman = BigInt(RIALS_PER_TOMAN) * 1_000_000n
  const amount = floor % millionToman === 0n
    ? `${toPersianDigits(String(floor / millionToman))} میلیون تومان`
    : formatToman(floor.toString())
  const destination = match.cities.length ? `به ${match.cities.join(' و ')}` : 'سراسر کشور'
  return { title: `ارسال رایگان ${destination}`, condition: `خرید ${strict ? 'بالای' : 'از'} ${amount}` }
}
