import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { PublicReviewList } from '@iranyaragh/contracts'
import { fixtureCatalogProducts } from '../../services/catalog/fixture-data'
import { ProductPage } from '../../views/ProductPage'
import { ProductIsland } from './ProductIsland'

vi.mock('../../views/ProductPage', () => ({ ProductPage: vi.fn(() => <h1>Product route</h1>) }))
const product = fixtureCatalogProducts[0]!
const reviews: PublicReviewList = { summary: { count: 0, average: null, counts: [0, 0, 0, 0, 0] }, items: [], meta: { page: 1, pages: 1, total: 0, perPage: 10 } }

describe('isolated product client entry', () => {
  it('preserves the product, review and server structured-data contract for a selected product route', () => {
    render(<MemoryRouter initialEntries={[`/products/${product.slug}?variant=example`]}><ProductIsland product={product} reviews={reviews} /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Product route' })).toBeVisible()
    expect(vi.mocked(ProductPage).mock.calls[0]?.[0]).toEqual({ initialProduct: product, initialReviews: reviews, serverStructuredData: true })
  })
  it('defaults to no reviews when the server cannot supply them', () => {
    render(<MemoryRouter initialEntries={[`/products/${product.slug}`]}><ProductIsland product={product} /></MemoryRouter>)
    expect(vi.mocked(ProductPage).mock.calls[0]?.[0]).toEqual({ initialProduct: product, initialReviews: null, serverStructuredData: true })
  })
})
