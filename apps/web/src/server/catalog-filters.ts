import { toLatinDigits } from '../lib/format'
import type { CatalogQuery } from '../services/catalog/types'
import type { SearchParams } from './policy'
// Existing bookmarks are exact IRR, including values not divisible by ten.
// New forms use explicit toman keys. Never infer units from the amount.
export function catalogPrices(query: SearchParams) {
  const legacy = query.minPrice !== undefined || query.maxPrice !== undefined
  const mixed = legacy && (query.minPriceToman !== undefined || query.maxPriceToman !== undefined)
  const keys = legacy ? ['minPrice', 'maxPrice'] : ['minPriceToman', 'maxPriceToman']
  const limit = legacy ? 15 : 14
  const values = keys.map(key => query[key])
  const bounds = values.map(value => {
    if (value === undefined || value === '') return undefined
    if (typeof value !== 'string' || value.length > limit) return null
    const digits = toLatinDigits(value)
    if (!/^\d+$/u.test(digits)) return null
    return legacy ? digits : String(BigInt(digits) * 10n)
  })
  const [minPrice, maxPrice] = bounds
  let error = ''
  if (mixed) error = 'فقط یک واحد برای قیمت‌ها انتخاب کنید. فیلترها را پاک کنید و دوباره وارد کنید.'
  else if (bounds.includes(null)) error = `هر قیمت را فقط یک بار با حداکثر ${legacy ? '۱۵' : '۱۴'} رقم، بدون علامت یا جداکننده وارد کنید.`
  else if (minPrice && maxPrice && BigInt(minPrice) > BigInt(maxPrice)) error = 'کمترین قیمت نباید از بیشترین قیمت بیشتر باشد.'
  return { keys, unit: legacy ? 'ریال' : 'تومان', error, minPrice, maxPrice }
}

/** Null means malformed input, never silently fall back to an unfiltered listing. */
export function catalogFilters(query: SearchParams, prices = catalogPrices(query)): CatalogQuery | null {
  const single = (key: string) => typeof query[key] === 'string' ? query[key] as string : undefined
  const sort = single('sort') ?? 'newest'
  if (!['newest', 'popular', 'price_asc', 'price_desc'].includes(sort)) return null
  if (prices.error) return null
  for (const key of ['available', 'discounted']) if (query[key] && single(key) !== 'true') return null
  const ids = single('ids')?.split(',')
  if (ids && (ids.length > 24 || ids.some(id => !/^[A-Za-z0-9_-]{1,128}$/u.test(id)))) return null
  const attributes: Record<string, string> = {}
  for (const key of Object.keys(query).filter(key => key.startsWith('attr.'))) {
    const code = key.slice(5), value = single(key)
    if (value === '') continue
    if (!/^[a-z0-9-]{1,40}$/u.test(code) || !value || !/^[a-z0-9-]{1,40}$/u.test(value)) return null
    attributes[code] = value
  }
  if (Object.keys(attributes).length > 8) return null
  return { sortBy: sort as CatalogQuery['sortBy'], minPrice: prices.minPrice ?? undefined, maxPrice: prices.maxPrice ?? undefined, available: single('available') === 'true', discounted: single('discounted') === 'true', brand: single('brand'), categoryId: single('categoryId'), ids, attributes }
}
export function listingHref(path: string, query: SearchParams, page: number) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (key !== 'page' && typeof value === 'string' && value) params.set(key, value)
  if (page > 1) params.set('page', String(page))
  return `${path}${params.size ? `?${params}` : ''}`
}
