import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublicProductMediaImage, PublicReviewList } from '@iranyaragh/contracts'
import type { CatalogProduct } from '../../../services/catalog/types'
import type { SearchParams } from '../../../server/policy'
import { ProductIsland } from '../../../components/next/ProductIsland'
import { productForRoute, eligibility, complementaryProducts } from '../../../server/catalog'
import { productReviews } from '../../../server/reviews'
import Page, { generateMetadata } from './page'

vi.mock('../../../server/catalog', () => ({ productForRoute: vi.fn(), eligibility: vi.fn(), complementaryProducts: vi.fn() }))
vi.mock('../../../server/reviews', () => ({ productReviews: vi.fn() }))
// Keep the real server route, metadata and structured-data logic. The interactive
// islands have their own tests; here their boundary must receive the exact data.
vi.mock('../../../components/next/ProductIsland', () => ({ ProductIsland: vi.fn(({ product }: { product: CatalogProduct }) => <h1>{product.name}</h1>) }))
vi.mock('../../../components/product/ProductGrid', () => ({ ProductGrid: ({ products }: { products: CatalogProduct[] }) => <ul>{products.map(product => <li key={product.id}>{product.name}</li>)}</ul> }))
vi.mock('../../../components/product/ProductBuyingGuide', () => ({ ProductBuyingGuide: ({ slug }: { slug: string }) => <p>راهنمای انتخاب {slug}</p> }))

const origin = 'https://iraniyaragh.com'
const cover: PublicProductMediaImage = {
  id: 'photo', kind: 'IMAGE', position: 0, role: 'PRIMARY', alt: 'نمای لولای کابینت', caption: null, width: 1280, height: 960,
  sources: [
    { url: '/media/test-small.webp', width: 320, height: 240, type: 'image/webp' },
    { url: '/media/test-large.webp', width: 1280, height: 960, type: 'image/webp' },
    { url: '/media/test-medium.webp', width: 640, height: 480, type: 'image/webp' },
  ],
}
const item: CatalogProduct = {
  id: 'p-1', slug: 'sample-hinge', name: 'لولای نمونه', description: '<h2>راهنما</h2><p>لولای مناسب برای کابینت.</p>',
  brand: 'برند نمونه', category: { id: 'c-1', slug: 'hinges', name: 'لولا' }, image: '', media: [cover],
  variants: [{ id: 'v-1', sku: 'HINGE-1', title: null, price: { amount: '9007199254740993', currency: 'IRR' }, stockStatus: 'IN_STOCK', attributes: [] }],
  price: { amount: '9007199254740993', currency: 'IRR' }, oldPrice: null, rating: null, reviews: 0, stockStatus: 'IN_STOCK', badge: null,
}
const reviews: PublicReviewList = { summary: { count: 1, average: 5, counts: [0, 0, 0, 0, 1] }, items: [], meta: { page: 1, pages: 1, total: 1, perPage: 10 } }
const props = (query: SearchParams = {}) => ({ params: Promise.resolve({ slug: item.slug }), searchParams: Promise.resolve(query) })
function readGraph(container: HTMLElement) {
  return JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!) as Array<Record<string, unknown>>
}

describe('server product route and isolated client entry', () => {
  beforeEach(() => {
    vi.stubEnv('PUBLIC_WEB_ORIGIN', origin)
    vi.stubEnv('APP_ENVIRONMENT', 'production')
    vi.mocked(productForRoute).mockResolvedValue(item)
    vi.mocked(eligibility).mockResolvedValue(true)
    vi.mocked(productReviews).mockResolvedValue(reviews)
    vi.mocked(complementaryProducts).mockResolvedValue([])
  })
  afterEach(() => vi.unstubAllEnvs())

  it('projects the approved SEO text, widest real rendition and canonical URL from a valid public product', async () => {
    vi.mocked(productForRoute).mockResolvedValue({ ...item, seoTitle: ' عنوان دقیق ', seoDescription: ' توضیح تأییدشده ', seoOgTitle: 'عنوان اجتماعی', seoOgDescription: 'متن اجتماعی' })
    const query = { variant: 'v-1' }
    const metadata = await generateMetadata(props(query))
    expect(productForRoute).toHaveBeenCalledWith(item.slug, query)
    expect(eligibility).toHaveBeenCalledWith('products', item.slug)
    expect(metadata).toMatchObject({
      title: 'عنوان دقیق | ایرانی یراق', description: 'توضیح تأییدشده',
      alternates: { canonical: origin + '/products/sample-hinge' }, robots: { index: true, follow: true },
      openGraph: { title: 'عنوان اجتماعی', description: 'متن اجتماعی', images: [{ url: '/media/test-large.webp', width: 1280, height: 960, alt: cover.alt }] },
      twitter: { card: 'summary_large_image' },
    })
  })

  it('uses visible description and title when overrides are blank, and prevents indexing a stale variant', async () => {
    vi.mocked(productForRoute).mockResolvedValue({ ...item, seoTitle: ' ', seoDescription: ' ', media: [{ ...cover, alt: '' }] })
    const metadata = await generateMetadata(props({ variant: 'stale' }))
    expect(metadata.title).toBe('لولای نمونه | ایرانی یراق')
    expect(metadata.description).toContain('لولای مناسب برای کابینت')
    expect(metadata.description).not.toContain('راهنما')
    expect(metadata.robots).toEqual({ index: false, follow: true })
    expect(metadata.openGraph).toMatchObject({ images: [{ alt: item.name, url: '/media/test-large.webp' }] })
  })

  it.each([{ media: [] }, { media: [{ ...cover, sources: [] }] }])('uses the existing brand share image for absent or incomplete product media', async ({ media }) => {
    vi.mocked(productForRoute).mockResolvedValue({ ...item, media })
    vi.mocked(eligibility).mockResolvedValue(false)
    const metadata = await generateMetadata(props())
    expect(metadata.robots).toEqual({ index: false, follow: true })
    expect(metadata.openGraph).toMatchObject({ images: [{ url: origin + '/brand/wordmark-print.png?v=20261104' }] })
    expect(metadata.twitter).toMatchObject({ card: 'summary' })
  })

  it('retains the public product graph, review snapshot, buying guide and complementary links through the moved route entry', async () => {
    const related = { ...item, id: 'p-2', slug: 'related-hinge', name: 'لولای مکمل' }
    vi.mocked(complementaryProducts).mockResolvedValue([related])
    const query = { variant: 'v-1' }
    const view = render(await Page(props(query)))
    expect(productForRoute).toHaveBeenCalledWith(item.slug, query)
    expect(productReviews).toHaveBeenCalledWith(item.slug)
    expect(complementaryProducts).toHaveBeenCalledWith(item.slug)
    expect(vi.mocked(ProductIsland).mock.calls[0]?.[0]).toEqual({ product: item, reviews })
    expect(screen.getByRole('heading', { name: item.name, level: 1 })).toBeVisible()
    expect(screen.getByText('راهنمای انتخاب sample-hinge')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'محصولات مکمل' })).toBeVisible()
    expect(screen.getByText(related.name)).toBeVisible()
    const graph = readGraph(view.container)
    expect(graph).toHaveLength(2)
    expect(graph[0]).toMatchObject({ '@type': 'Product', sku: 'HINGE-1', offers: { price: '9007199254740993', priceCurrency: 'IRR' }, aggregateRating: { ratingValue: 5 } })
    expect(graph[1]).toMatchObject({ '@type': 'BreadcrumbList', itemListElement: [{ name: 'خانه' }, { name: 'لولا', item: origin + '/categories/hinges' }, { name: item.name }] })
  })

  it('renders an unpriced eligible product without inventing an offer, retaining the category-free breadcrumb', async () => {
    const unpriced = { ...item, category: null, variants: [], priceAvailable: false }
    vi.mocked(productForRoute).mockResolvedValue(unpriced)
    vi.mocked(productReviews).mockResolvedValue(null)
    const view = render(await Page(props()))
    const graph = readGraph(view.container)
    expect(graph).toHaveLength(1)
    expect(graph[0]).toMatchObject({ '@type': 'BreadcrumbList', itemListElement: [{ name: 'خانه' }, { name: item.name }] })
    expect(vi.mocked(ProductIsland).mock.calls[0]?.[0]).toEqual({ product: unpriced, reviews: null })
    expect(screen.queryByRole('heading', { name: 'محصولات مکمل' })).not.toBeInTheDocument()
  })

  it.each([[true, { variant: 'stale' }], [false, {}]] as const)('does not publish structured data or a guide for a nonindexable request', async (indexable, query) => {
    vi.mocked(eligibility).mockResolvedValue(indexable)
    const view = render(await Page(props(query)))
    expect(view.container.querySelector('script[type="application/ld+json"]')).toBeNull()
    expect(screen.queryByText('راهنمای انتخاب sample-hinge')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: item.name, level: 1 })).toBeVisible()
  })

  it('propagates product lookup errors without manufacturing a page', async () => {
    const error = Error('Missing product')
    vi.mocked(productForRoute).mockRejectedValue(error)
    await expect(Page(props())).rejects.toThrow(error.message)
    await expect(generateMetadata(props())).rejects.toThrow(error.message)
    expect(productReviews).not.toHaveBeenCalled()
  })
})
