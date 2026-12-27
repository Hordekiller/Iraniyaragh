import { render, screen, waitFor, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { CatalogProvider } from '../state/CatalogProvider'
import type { CatalogApi, CatalogCategory, CatalogProduct } from '../services/catalog/types'
import { HomePage, type HomeCatalog } from './HomePage'

function product(id: string, discount = false): CatalogProduct {
  return { id, slug: id, name: id, brand: null, category: null, image: '/images/product.webp', media: [], variants: [], description: null, price: { amount: '100000', currency: 'IRR' }, oldPrice: discount ? { amount: '200000', currency: 'IRR' } : null, rating: null, reviews: 0, stockStatus: 'IN_STOCK', badge: null }
}
function category(id: string, name: string, parentId: string | null = null): CatalogCategory {
  return { id, slug: id, name, parentId, image: '', productCount: 5 }
}
const rail = category('rails', 'ریل')
const leg = category('legs', 'پایه')
const shared = category('shared', 'اتصالات', rail.id)
const empty = category('empty', 'خالی')
const offline = category('offline', 'ناموفق')
const sale1 = product('ریل-۱', true), sale2 = product('ریل-۲', true), sale3 = product('ریل-۳', true), sale4 = product('پایه-۱', true)
const railRegular = product('ریل-۴'), legRegular = product('پایه-۲')
const collections: HomeCatalog['categoryCollections'] = [
  { category: rail, products: [sale1, sale2, sale3, railRegular], sortBy: 'BESTSELLING' },
  { category: leg, products: [sale4, railRegular, legRegular], sortBy: 'NEWEST' },
  { category: shared, products: [sale1, railRegular], sortBy: 'NEWEST' },
  { category: empty, products: [], sortBy: 'NEWEST' },
  { category: offline, products: null, sortBy: 'NEWEST' },
]
const categories = [rail, leg, shared, empty, offline]
const snapshot: HomeCatalog = { categories: categories.filter(c => c.parentId === null), categoryCollections: collections }

function fixture(initialCatalog?: HomeCatalog) {
  const listProducts = vi.fn(async (query: Parameters<CatalogApi['listProducts']>[0]) => {
    const items = collections.find(c => c.category.id === query?.categoryId)?.products
    if (items == null) throw new Error('unavailable')
    return { items, meta: { page: 1, perPage: 8, total: items.length, pages: 1 } }
  })
  const api = {
    listCategories: vi.fn(async () => categories),
    getHomepageCollections: vi.fn(async () => ({ version: 1, updatedAt: null, sections: collections.map(item => ({ categoryId: item.category.id, sortBy: item.sortBy })) })),
    getProductBySlug: vi.fn(),
    listProducts,
  } satisfies CatalogApi
  return { api, element: <MemoryRouter><CatalogProvider api={api}><HomePage initialCatalog={initialCatalog} highlightsSlot={<span />} /></CatalogProvider></MemoryRouter> }
}
function cardIds(root: ParentNode) {
  return Array.from(root.querySelectorAll('[data-shop-list^="home-"] [data-shop-product]'), node => node.getAttribute('data-shop-product'))
}
const expected = [railRegular.id, sale1.id, sale2.id, sale3.id, sale4.id, legRegular.id]

describe('homepage merchandising discovery', () => {
  it('renders every unique card in the server HTML and hydrates unchanged, with no extra catalog requests', () => {
    const { element, api } = fixture(snapshot)
    const container = document.createElement('div')
    container.innerHTML = renderToString(element)
    expect(cardIds(container)).toEqual(expected)
    expect(new Set(cardIds(container)).size).toBe(expected.length)
    expect(container.querySelectorAll('[data-shop-list="home-offers"] ul[dir="rtl"] li')).toHaveLength(4)
    document.body.appendChild(container)
    const { unmount } = render(element, { container, hydrate: true })
    expect(cardIds(container)).toEqual(expected)
    expect(api.listProducts).not.toHaveBeenCalled()
    expect(api.listCategories).not.toHaveBeenCalled()
    expect(api.getHomepageCollections).not.toHaveBeenCalled()
    const railSection = screen.getByRole('region', { name: 'پرفروش‌های ریل' })
    expect(within(railSection).getByRole('link', { name: 'مشاهده همه' })).toHaveAttribute('href', '/categories/rails')
    const offerSection = screen.getByRole('region', { name: 'پیشنهادهای ویژه' })
    expect(within(offerSection).getByRole('link', { name: 'مشاهده همه' })).toHaveAttribute('href', '/search')
    const discovery = screen.getByRole('region', { name: 'جدیدترین اتصالات' })
    expect(within(discovery).getByRole('link', { name: 'مشاهده همه' })).toHaveAttribute('href', '/categories/shared')
    expect(within(discovery).getByText(/در مجموعه‌های دیگر همین صفحه/)).toBeInTheDocument()
    expect(within(discovery).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('region', { name: 'جدیدترین خالی' })).toBeNull()
    expect(screen.getByRole('region', { name: 'محصولات ناموفق' })).toHaveTextContent('کالاهای این دسته فعلاً دریافت نشدند.')
    unmount()
    container.remove()
  })

  it('applies the same ordering and discovery behavior to client-loaded snapshots without refetching to refill gaps', async () => {
    const { element, api } = fixture()
    const { container } = render(element)
    await waitFor(() => expect(cardIds(container)).toEqual(expected))
    expect(api.getHomepageCollections).toHaveBeenCalledTimes(1)
    expect(api.listCategories).toHaveBeenCalledTimes(1)
    expect(api.listProducts).toHaveBeenCalledTimes(collections.length)
    expect(api.listProducts).toHaveBeenCalledWith({ categoryId: rail.id, sortBy: 'popular', perPage: 8 })
    expect(api.listProducts).toHaveBeenCalledWith({ categoryId: leg.id, sortBy: 'newest', perPage: 8 })
    expect(within(screen.getByRole('region', { name: 'جدیدترین اتصالات' })).getByRole('link', { name: 'مشاهده همه' })).toHaveAttribute('href', '/categories/shared')
  })
})
