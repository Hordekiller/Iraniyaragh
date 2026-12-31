import { afterEach, describe, expect, it, vi } from 'vitest'
import { CatalogError } from './errors'
import { CatalogHttpClient } from './http'

const image = { id: 'media-1', kind: 'IMAGE' as const, position: 0, role: 'PRIMARY' as const, alt: 'دریل', caption: null, width: 640, height: 640, sources: [{ url: '/media/products/p.webp', width: 640, height: 640, type: 'image/webp' }] }

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('CatalogHttpClient', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('validates the same public hero projection for browser and server adapters', async () => {
    const slide = { id: 'hero-1', title: 'عنوان', subtitle: null, ctaLabel: 'مشاهده', href: '/search', imageAlt: 'یراق', desktopImage: { url: '/images/hero.webp', width: 1200, height: 600 }, mobileImage: null }
    const fetcher = vi.fn().mockResolvedValueOnce(response({ data: { banners: [slide] } })).mockResolvedValueOnce(response({ data: { banners: [] } })).mockResolvedValueOnce(response({ data: null }))
    const client = new CatalogHttpClient({ baseUrl: '/backend', fetch: fetcher })
    await expect(client.getHomepageHero()).resolves.toEqual([slide])
    expect(fetcher).toHaveBeenCalledWith('/backend/api/v1/catalog/homepage-hero', expect.anything())
    await expect(client.getHomepageHero()).resolves.toEqual([])
    await expect(client.getHomepageHero()).rejects.toMatchObject({ code: 'INTERNAL_ERROR' })
  })

  it('requests the live highlights contract with cancellation and fails closed on malformed payloads', async () => {
    const group = {id:'g',title:'آموزش',coverUrl:'/media/cover.webp',slides:[]}
    const fetcher=vi.fn().mockResolvedValueOnce(response({data:{highlights:[group]}})).mockResolvedValueOnce(response({data:{highlights:null}}))
    const client=new CatalogHttpClient({baseUrl:'/backend',fetch:fetcher})
    const controller=new AbortController()
    expect(await client.getHomepageHighlights(controller.signal)).toEqual([group])
    expect(fetcher).toHaveBeenCalledWith('/backend/api/v1/catalog/homepage-highlights',expect.objectContaining({signal:controller.signal}))
    expect(await client.getHomepageHighlights()).toEqual([])
  })

  it('preserves the native browser fetch receiver', async () => {
    const nativeLikeFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation')
      return Promise.resolve(response({ data: { items: [] } }))
    })
    vi.stubGlobal('fetch', nativeLikeFetch)

    await expect(new CatalogHttpClient().listCategories()).resolves.toEqual([])
    expect(nativeLikeFetch).toHaveBeenCalledTimes(1)
  })

  it('preserves parent IDs from the public contract for category drill-down', async () => {
    const fetcher = vi.fn(async () => response({ data: { items: [
      { id: 'root', parentId: null, name: 'کابینت', slug: 'cabinet', productCount: 0 },
      { id: 'child', parentId: 'root', name: 'لولا', slug: 'hinges', productCount: 0 },
      { id: 'leaf', parentId: 'child', name: 'لولا آرام‌بند', slug: 'soft-close', productCount: 0 },
    ] } }))

    await expect(new CatalogHttpClient({ fetch: fetcher }).listCategories()).resolves.toMatchObject([
      { id: 'root', parentId: null }, { id: 'child', parentId: 'root' }, { id: 'leaf', parentId: 'child' },
    ])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('carries thumbnail and original independently, remaining compatible with older category responses', async () => {
    const image = { url: '/media/full.jpeg', width: 1200, height: 1200 }
    const thumbnail = { url: '/media/thumbnail.webp', width: 160, height: 160 }
    const fetcher = vi.fn(async () => response({ data: { items: [
      { id: 'root', name: 'لولا', slug: 'hinges', parentId: null, productCount: 3, image, thumbnail },
      { id: 'old', name: 'ریل', slug: 'rails', parentId: null, productCount: 4, image },
    ] } }))
    const [current, legacy] = await new CatalogHttpClient({ fetch: fetcher }).listCategories()
    expect(current).toMatchObject({ image: image.url, thumbnail })
    expect(legacy).toMatchObject({ image: image.url })
    expect(legacy).not.toHaveProperty('thumbnail')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('maps live public list data and resolves category filters', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/categories')) return response({ data: { items: [{ id: 'cat-1', parentId: null, name: 'ابزار', slug: 'tools', productCount: 2 }] } })
      if (url.includes('/products?')) return response({ data: { items: [{ id: 'p-1', name: 'دریل', slug: 'drill', status: 'PUBLISHED', brandId: null, categoryId: 'cat-1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', primaryMedia: image, stockStatus: 'LOW_STOCK', startingPrice: { amount: '1250000', currency: 'IRR' } }], meta: { page: 1, perPage: 100, total: 1, pages: 1 } } })
      if (url.includes('/reviews/summaries')) return response({ data: { items: [{ productId: 'p-1', average: 4.5, count: 6 }] } })
      throw new Error(`unexpected request: ${url}`)
    })
    const result = await new CatalogHttpClient({ baseUrl: '/backend', fetch: fetcher }).listProducts({ categorySlug: 'tools' })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(result.items[0]).toMatchObject({ id: 'p-1', price: { amount: '1250000', currency: 'IRR' }, image: image.sources[0].url, stockStatus: 'LOW_STOCK', rating: 4.5, reviews: 6 })
    expect(String(fetcher.mock.calls[1]?.[0])).toContain('categoryId=cat-1')
  })

  it('shows no rating when the reviews service fails, instead of inventing one', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/reviews/summaries')) throw new Error('down')
      return response({ data: { items: [{ id: 'p-1', name: 'دریل', slug: 'drill', status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', primaryMedia: image, stockStatus: 'IN_STOCK', startingPrice: { amount: '1', currency: 'IRR' } }], meta: { page: 1, perPage: 100, total: 1, pages: 1 } } })
    })
    const result = await new CatalogHttpClient({ fetch: fetcher }).listProducts()
    expect(result.items[0]).toMatchObject({ rating: null, reviews: 0 })
  })

  it('batches only home shelf ratings, deduplicating IDs while keeping each listing and its order', async () => {
    const product = (id: string, amount: string) => ({ id, name: id, slug: id, startingPrice: { amount, currency: 'IRR' }, stockStatus: 'IN_STOCK' })
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://example.test')
      if (url.pathname.endsWith('/reviews/summaries')) {
        expect(url.searchParams.get('ids')).toBe('a,b,c')
        return response({ data: { items: [{ productId: 'a', average: 4.5, count: 2 }] } })
      }
      const first = url.searchParams.get('categoryId') === 'one'
      return response({ data: { items: first ? [product('a', '1000'), product('b', '2000')] : [product('c', '3000'), product('a', '1100')], meta: { page: 1, perPage: 8, total: 2, pages: 1 } } })
    })
    const client = new CatalogHttpClient({ fetch: fetcher })
    const shelves = await client.listHomepageProductShelves([{ categoryId: 'one', perPage: 8 }, { categoryId: 'two', perPage: 8 }])
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(shelves.map(shelf => shelf.items.map(item => [item.id, item.price.amount, item.rating, item.reviews]))).toEqual([
      [['a','1000',4.5,2],['b','2000',null,0]], [['c','3000',null,0],['a','1100',4.5,2]],
    ])
    expect(await client.listHomepageProductShelves([])).toEqual([])
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('bounds review batches and still returns all shelf rows if a rating batch fails', async () => {
    const reviewSizes: number[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://example.test')
      if (url.pathname.endsWith('/reviews/summaries')) {
        reviewSizes.push((url.searchParams.get('ids') ?? '').split(',').length)
        return response({}, 503)
      }
      const categoryId = url.searchParams.get('categoryId')
      return response({ data: { items: Array.from({ length: 8 }, (_, i) => ({ id: categoryId + '-' + i, name: 'test', slug: 'test-' + i, startingPrice: { amount: '1000', currency: 'IRR' } })), meta: { page: 1, perPage: 8, total: 8, pages: 1 } } })
    })
    const client = new CatalogHttpClient({ fetch: fetcher })
    const shelves = await client.listHomepageProductShelves(Array.from({ length: 8 }, (_, i) => ({ categoryId: 'category-' + i, perPage: 8 })))
    expect(reviewSizes.sort((a,b) => a-b)).toEqual([14,50])
    expect(fetcher).toHaveBeenCalledTimes(10)
    expect(shelves).toHaveLength(8)
    expect(shelves.flatMap(shelf => shelf.items)).toHaveLength(64)
    expect(shelves.every(shelf => shelf.items.every(item => item.rating === null && item.reviews === 0))).toBe(true)
  })

  it('bounds curated catalog reads to the requested page size', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain('perPage=8')
      expect(String(input)).toContain('categoryId=cat-1')
      return response({ data: { items: [], meta: { page: 1, perPage: 8, total: 0, pages: 0 } } })
    })
    await new CatalogHttpClient({ fetch: fetcher }).listProducts({ categoryId: 'cat-1', perPage: 8 })
  })

  it('uses the API sales ranking for bestseller requests and loads admin-selected homepage sections', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/homepage-collections')) return response({ data: { config: { version: 3, sections: [{ categoryId: 'cat-1', sortBy: 'BESTSELLING' }], updatedAt: null } } })
      expect(url).toContain('sortBy=popular')
      return response({ data: { items: [], meta: { page: 1, perPage: 8, total: 0, pages: 0 } } })
    })
    const client = new CatalogHttpClient({ fetch: fetcher })
    await expect(client.getHomepageCollections()).resolves.toMatchObject({ version: 3, sections: [{ categoryId: 'cat-1', sortBy: 'BESTSELLING' }] })
    await client.listProducts({ categoryId: 'cat-1', sortBy: 'popular', perPage: 8 })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('maps detail primary media and active variant price', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('/availability')
      ? response({ items: [{ variantId: 'v-1', status: 'IN_STOCK' }] })
      : response({ data: { product: { id: 'p-1', name: 'دریل', slug: 'drill', status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', description: 'توضیح', brand: { id: 'b', name: 'نام نمایشی برند', slug: 'stored-brand' }, category: null, variants: [{ id: 'v-1', isActive: true, salePrice: { amount: '990000', currency: 'IRR' } }], media: [image] } } }))
    const product = await new CatalogHttpClient({ fetch: fetcher }).getProductBySlug('drill/blue')
    expect(fetcher).toHaveBeenCalledWith('/api/v1/catalog/products/drill%2Fblue', expect.anything())
    expect(product).toMatchObject({ price: { amount: '990000' }, description: 'توضیح', image: image.sources[0].url, stockStatus: 'IN_STOCK', brandSlug: 'stored-brand' })
    expect(product.media).toEqual([image])
  })

  it('renders an unsellable published product without sending an invalid empty availability query', async () => {
    const fetcher = vi.fn(async () => response({ data: { product: { id: 'p-1', name: 'محصول', slug: 'empty', description: null, brand: null, category: null, variants: [], media: [] } } }))
    await expect(new CatalogHttpClient({ fetch: fetcher }).getProductBySlug('empty')).resolves.toMatchObject({ variants: [], stockStatus: 'UNKNOWN', priceAvailable: false })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('derives low and out of stock states from public availability', async () => {
    const detail = { data: { product: { id: 'p-1', name: 'محصول', slug: 'item', status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', description: null, brand: null, category: null, variants: [{ id: 'v-1', isActive: true, salePrice: null }, { id: 'v-2', isActive: true, salePrice: null }], media: [] } } }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('/availability')
      ? response({ items: [{ variantId: 'v-1', status: 'OUT_OF_STOCK' }, { variantId: 'v-2', status: 'LOW_STOCK' }] })
      : response(detail))
    await expect(new CatalogHttpClient({ fetch: fetcher }).getProductBySlug('item')).resolves.toMatchObject({ stockStatus: 'LOW_STOCK' })

    const outFetcher = vi.fn(async (input: RequestInfo | URL) => String(input).includes('/availability')
      ? response({ items: [{ variantId: 'v-1', status: 'OUT_OF_STOCK' }, { variantId: 'v-2', status: 'OUT_OF_STOCK' }] })
      : response(detail))
    await expect(new CatalogHttpClient({ fetch: outFetcher }).getProductBySlug('item')).resolves.toMatchObject({ stockStatus: 'OUT_OF_STOCK' })
  })

  it('fails closed when availability is unavailable or malformed', async () => {
    const detail = { data: { product: { id: 'p-1', name: 'محصول', slug: 'item', status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', description: null, brand: null, category: null, variants: [{ id: 'v-1', isActive: true, salePrice: null }], media: [] } } }
    await expect(new CatalogHttpClient({ fetch: vi.fn(async (input: RequestInfo | URL) => String(input).includes('/availability') ? response({ nope: true }) : response(detail)) }).getProductBySlug('item'))
      .rejects.toMatchObject({ code: 'INTERNAL_ERROR' })
    await expect(new CatalogHttpClient({ fetch: vi.fn(async (input: RequestInfo | URL) => { if (String(input).includes('/availability')) throw new Error('offline'); return response(detail) }) }).getProductBySlug('item'))
      .rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' })
  })

  it('resolves brands and returns an empty page for unknown filters', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/brands')) return response({ data: { items: [{ id: 'brand-1', name: 'آریا', slug: 'arya' }] } })
      if (url.includes('brandId=brand-1')) return response({ data: { items: [], meta: { page: 1, perPage: 100, total: 0, pages: 0 } } })
      throw new Error(`unexpected request: ${url}`)
    })
    const client = new CatalogHttpClient({ fetch: fetcher })
    expect((await client.listProducts({ brand: 'arya' })).meta.total).toBe(0)
    expect((await client.listProducts({ brand: 'missing' })).items).toEqual([])
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/brands'))).toHaveLength(2)
  })

  it('uses a safe placeholder for products without media or price', async () => {
    const fetcher = vi.fn(async () => response({ data: { items: [{ id: 'p-2', name: 'محصول', slug: 'item', status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', primaryMedia: null, startingPrice: null }], meta: { page: 1, perPage: 100, total: 1, pages: 1 } } }))
    const product = (await new CatalogHttpClient({ fetch: fetcher }).listProducts()).items[0]
    expect(product).toMatchObject({ image: '/images/tool1.jpg', price: { amount: '0', currency: 'IRR' }, priceAvailable: false, stockStatus: 'UNKNOWN' })
  })

  it('normalizes transport, API and malformed responses', async () => {
    await expect(new CatalogHttpClient({ fetch: vi.fn(async () => { throw new Error('offline') }) }).listCategories()).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' })
    await expect(new CatalogHttpClient({ fetch: vi.fn(async () => response({ code: 'NOT_FOUND', message: 'missing', requestId: 'req-1' }, 404)) }).listCategories()).rejects.toMatchObject({ code: 'NOT_FOUND', statusCode: 404, requestId: 'req-1' })
    const error = new CatalogHttpClient({ fetch: vi.fn(async () => response({ nope: true })) })
    await expect(error.listCategories()).rejects.toBeInstanceOf(CatalogError)
  })

  it('retries categories after a transient transport failure', async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response({ data: { items: [{ id: 'cat-1', parentId: null, name: 'ابزار', slug: 'tools', productCount: 1 }] } }))
    const client = new CatalogHttpClient({ fetch: fetcher })

    await expect(client.listCategories()).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' })
    await expect(client.listCategories()).resolves.toMatchObject([{ slug: 'tools' }])
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
