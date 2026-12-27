import { describe, expect, it } from 'vitest'
import type { CatalogCategory, CatalogProduct } from '../services/catalog/types'
import { planHomeMerchandising, type HomeCategoryCollection } from './home-merchandising'

function product(id: string, offer = false): CatalogProduct {
  return { id, slug: id, name: id, brand: null, category: null, image: '/images/product.webp', media: [], variants: [], description: null, price: { amount: '100000', currency: 'IRR' }, oldPrice: offer ? { amount: '200000', currency: 'IRR' } : null, rating: null, reviews: 0, stockStatus: 'IN_STOCK', badge: null }
}
function section(id: string, products: CatalogProduct[] | null, sortBy: HomeCategoryCollection['sortBy'] = 'NEWEST'): HomeCategoryCollection {
  const category: CatalogCategory = { id, parentId: null, slug: id, name: id, image: '', productCount: products?.length ?? 0 }
  return { category, products, sortBy }
}
const ids = (products: CatalogProduct[] | null) => products?.map(p => p.id) ?? null

describe('homepage merchandising allocation', () => {
  it('removes precisely four duplicated offer cards from a 61-slot, 57-product snapshot while preserving all products', () => {
    const items = Array.from({ length: 57 }, (_, index) => product('item-' + index, [0, 1, 2, 8].includes(index)))
    const collections = Array.from({ length: 8 }, (_, index) => section('cat-' + index, items.slice(index * 8, (index + 1) * 8)))
    const before = structuredClone(collections)
    const { categoryCollections, offerProducts } = planHomeMerchandising(collections)
    expect(ids(offerProducts)).toEqual(['item-0', 'item-1', 'item-2', 'item-8'])
    expect(ids(categoryCollections[0]!.products)).toEqual(items.slice(3, 8).map(p => p.id))
    expect(ids(categoryCollections[1]!.products)).toEqual(items.slice(9, 16).map(p => p.id))
    const all = [...offerProducts, ...categoryCollections.flatMap(c => c.products ?? [])]
    expect(all).toHaveLength(57)
    expect(new Set(all.map(p => p.id))).toEqual(new Set(items.map(p => p.id)))
    expect(collections).toEqual(before)
    expect(categoryCollections.map(item => item.category.id)).toEqual(collections.map(item => item.category.id))
  })

  it('preserves first eligible offer and first non-offer occurrence, upstream order and admin sort; keeps a discovery marker only when populated cards were removed', () => {
    const a = product('a', true), b = product('b'), c = product('c')
    const collections = [section('a', [a, b, b], 'BESTSELLING'), section('b', [a, b, c]), section('c', [a, b]), section('empty', []), section('offline', null)]
    const { categoryCollections, offerProducts } = planHomeMerchandising(collections)
    expect(offerProducts).toEqual([a])
    expect(categoryCollections.map(item => [ids(item.products), item.discoveryOnly, item.sortBy])).toEqual([
      [['b'], false, 'BESTSELLING'], [['c'], false, 'NEWEST'], [[], true, 'NEWEST'], [[], false, 'NEWEST'], [null, false, 'NEWEST'],
    ])
    expect(categoryCollections[0]!.products?.[0]).toBe(b)
  })

  it('does not allocate unavailable or unverified discount prices to the offers section and handles an empty configuration', () => {
    const unavailablePrice = { ...product('a', true), priceAvailable: false }
    const equalPrice = { ...product('b', true), oldPrice: { amount: '100000', currency: 'IRR' as const } }
    const all = [unavailablePrice, equalPrice, product('c')]
    const result = planHomeMerchandising([section('category', all)])
    expect(result.offerProducts).toEqual([])
    expect(result.categoryCollections[0]?.products).toEqual(all)
    expect(planHomeMerchandising([])).toEqual({ offerProducts: [], categoryCollections: [] })
  })
})
