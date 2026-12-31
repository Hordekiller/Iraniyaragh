import type { CatalogCategory } from './types'

/** Use the published tree and existing admin-controlled storefront ordering. */
export function homepageRootCategories(categories: CatalogCategory[]): CatalogCategory[] {
  return categories.filter(category => category.parentId === null)
    .sort((left, right) => (left.shopOrder ?? 0) - (right.shopOrder ?? 0))
}
