import type { CatalogProduct } from '../services/catalog/types'

/** Whole-percent discount, only when a verified higher previous price exists. */
export function verifiedDiscountPercent(product: Pick<CatalogProduct, 'price' | 'oldPrice' | 'priceAvailable'>): number | null {
  if (!product.oldPrice || product.priceAvailable === false || product.price.currency !== 'IRR' || product.oldPrice.currency !== 'IRR') return null
  if (!/^\d+$/.test(product.price.amount) || !/^\d+$/.test(product.oldPrice.amount)) return null
  const was = BigInt(product.oldPrice.amount)
  const now = BigInt(product.price.amount)
  if (was <= now || now <= 0n) return null
  const percent = Number(((was - now) * 100n) / was)
  return percent >= 1 ? percent : null
}

