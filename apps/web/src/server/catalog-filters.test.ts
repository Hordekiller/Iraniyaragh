import { describe, expect, it } from 'vitest'
import { catalogFilters, listingHref } from './catalog-filters'
describe('URL catalog filters', () => {
  it('keeps integer IRR, attributes and sort in the server query', () => {
    expect(catalogFilters({ sort: 'price_desc', minPrice: '100', maxPrice: '999999999999999', available: 'true', discounted: 'true', 'attr.color': 'black' })).toMatchObject({ sortBy: 'price_desc', minPrice: '100', maxPrice: '999999999999999', available: true, discounted: true, attributes: { color: 'black' } })
  })
  it.each([{ sort: 'bad' }, { minPrice: '-1' }, { minPrice: '100', maxPrice: '99' }, { available: 'yes' }, { ids: 'a,b;drop' }])('rejects malformed query %j', query => { expect(catalogFilters(query)).toBeNull() })
  it('keeps filters in pagination and omits empty form controls', () => {
    expect(listingHref('/catalog', { page: '2', sort: 'popular', discounted: 'true', minPrice: '' }, 3)).toBe('/catalog?sort=popular&discounted=true&page=3')
    expect(catalogFilters({ minPrice: '', maxPrice: '', 'attr.color': '' })).toMatchObject({ attributes: {} })
  })
})

describe('explicit catalog price units', () => {
  it.each(['280000', '۲۸۰۰۰۰', '٢٨٠٠٠٠', '۲8٠0۰0'])('converts %s toman exactly once across pages', value => {
    const path = listingHref('/catalog', { minPriceToman: value }, 2)
    const query = Object.fromEntries(new URL(path, 'https://example.test').searchParams)
    expect(catalogFilters(query)?.minPrice).toBe('2800000')
  })
  it('preserves rial precision, zero and empty bounds', () => {
    expect(catalogFilters({ minPrice: '۲۸۰۰۰۰', maxPrice: '280001' })).toMatchObject({ minPrice: '280000', maxPrice: '280001' })
    expect(catalogFilters({ minPriceToman: '۰', maxPriceToman: '99999999999999' })).toMatchObject({ minPrice: '0', maxPrice: '999999999999990' })
    expect(catalogFilters({ minPriceToman: '' })?.minPrice).toBeUndefined()
  })
  it.each(['+1', '-1', '1.1', '1e5', '1,000', '۱٬۰۰۰', '1 000', '100000000000000', '１', '۱\u200f'])('rejects %s', value => {
    expect(catalogFilters({ minPriceToman: value })).toBeNull()
  })
  it('refuses mixed units, duplicate bounds and reversed ranges', () => {
    expect(catalogFilters({ minPrice: '1', maxPriceToman: '2' })).toBeNull()
    expect(catalogFilters({ minPriceToman: ['1', '1'] })).toBeNull()
    expect(catalogFilters({ minPriceToman: '۳', maxPriceToman: '٢' })).toBeNull()
  })
})
