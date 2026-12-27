import type { CatalogCategory, CatalogProduct } from '../services/catalog/types'
import { verifiedDiscountPercent } from './discount'

export type HomeCategoryCollection = {
  category: CatalogCategory
  sortBy: 'NEWEST' | 'BESTSELLING'
  products: CatalogProduct[] | null
}

/**
 * A product card appears once across homepage merchandising. Offers have first
 * allocation, then admin-configured category order and the upstream sort order.
 * This is a presentation-only projection of the bounded catalog snapshots, not
 * a new ranking, availability policy or extra catalog request.
 */
export function planHomeMerchandising(collections: readonly HomeCategoryCollection[]) {
  const shown = new Set<string>()
  const offerProducts: CatalogProduct[] = []
  for (const { products } of collections) {
    for (const product of products ?? []) {
      if (shown.has(product.id) || verifiedDiscountPercent(product) === null) continue
      shown.add(product.id)
      offerProducts.push(product)
    }
  }
  const categoryCollections = collections.map(collection => {
    if (collection.products === null) return { ...collection, discoveryOnly: false }
    const products = collection.products.filter(product => {
      if (shown.has(product.id)) return false
      shown.add(product.id)
      return true
    })
    return {
      ...collection,
      products,
      // Distinguish deduplication from an actually empty or unavailable API
      // section. Keep a category discovery link rather than duplicate cards.
      discoveryOnly: collection.products.length > 0 && products.length === 0,
    }
  })
  return { offerProducts, categoryCollections }
}
