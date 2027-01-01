import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { apiOrigin, brands, catalogApi, categories, categoryEditorial, categoryFilters, complementaryProducts, eligibility, homeBanners, homeCatalog, homeHero, productForRoute, products, publicJson, resolveCategory, shopConfig } from './catalog'

const root = { id: 'cat-root', parentId: null, name: 'یراق', slug: 'hardware', productCount: 2 }
const child = { id: 'cat-child', parentId: root.id, name: 'لولا', slug: 'hinges', productCount: 1 }
const item = { id: 'product-public', slug: 'hinge', name: 'لولا', startingPrice: { amount: '1000', currency: 'IRR' } }
const brand = { id: 'brand-public', name: 'برند', slug: 'hardware-brand', productCount: 1 }
const variant = { id: 'variant-unique', sku: 'HINGE', isActive: true, salePrice: { amount: '1000', currency: 'IRR' } }
const detail = { ...item, brand: null, category: null, variants: [variant], media: [] }
const meta = { page: 1, perPage: 8, total: 1, pages: 1 }
const data = (body: unknown) => Response.json({ data: body })
const missing = () => Response.json({ code: 'NOT_FOUND', message: 'Missing' }, { status: 404 })

function installFetch(override?: (url: URL) => Response | undefined) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('http://127.0.0.1:4000')
    expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', signal: expect.any(AbortSignal) })
    expect(new Headers(init?.headers).has('Authorization')).toBe(false)
    expect(new Headers(init?.headers).has('Cookie')).toBe(false)
    const response = override?.(url)
    if (response) return response
    const path = url.pathname
    if (path === '/api/v1/catalog/categories') return data({ items: [root, child] })
    if (path.endsWith('/aliases/old-hardware')) return data({ slug: root.slug })
    if (path.endsWith('/aliases/missing-category')) return data({ slug: 'unknown-canonical' })
    if (path.endsWith('/aliases/self')) return data({ slug: 'self' })
    if (path.endsWith('/categories/hardware/seo')) return data({ seoBodyHtml: '<p>راهنما</p>', seoFaq: [{ question: 'سوال', answer: 'جواب' }, null, { question: 'invalid', answer: 3 }], guides: [null, { slug: '../invalid', label: 'Bad' }, { slug: 'first', label: ' One ' }, { slug: 'first', label: 'Duplicate' }, { slug: 'second', label: ' ' }, { slug: 'third', label: 42 }] })
    if (path.endsWith('/categories/hinges/seo')) return data({ seoBodyHtml: null, seoFaq: null })
    if (path.endsWith('/categories/cat-root/filters')) return data({ brandCounts: [{ brandId: brand.id, count: 1 }], attributes: [{ code: 'size', name: 'سایز', options: [{ code: 'small', label: 'کوچک' }] }] })
    if (path === '/api/v1/catalog/brands') return data({ items: [brand] })
    if (path === '/api/v1/catalog/homepage-collections') return data({ config: { version: 1, sections: [{ categoryId: root.id, sortBy: 'BESTSELLING' }, { categoryId: child.id, sortBy: 'NEWEST' }, { categoryId: 'missing', sortBy: 'NEWEST' }] } })
    if (path === '/api/v1/catalog/products') return data({ items: [item], meta })
    if (path === '/api/v1/reviews/summaries') return data({ items: [] })
    if (path === '/api/v1/catalog/products/hinge' || path === '/api/v1/catalog/products/old-hinge') return data({ product: detail })
    if (path === '/api/v1/catalog/products/invalid-canonical') return data({ product: { ...detail, slug: 'invalid/slug' } })
    if (path === '/api/v1/inventory/public/availability') return Response.json({ items: [{ variantId: variant.id, status: 'IN_STOCK' }] })
    if (path.endsWith('/products/hinge/complements')) return data({ items: [{ id: 'unavailable' }, { id: item.id }] })
    if (path.endsWith('/products/empty/complements')) return data({ items: [] })
    if (path === '/api/v1/catalog/shop') return data({ config: { sections: [] } })
    if (path.startsWith('/api/v1/discovery/catalog/')) return data({ indexable: true, canonicalPath: path.slice('/api/v1/discovery/catalog'.length) })
    if (path.endsWith('/unavailable')) return Response.json({ code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' }, { status: 503 })
    return missing()
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

describe('server public catalog SEO boundary', () => {
  beforeEach(() => {
    vi.stubEnv('APP_ENVIRONMENT', 'production')
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000')
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'false')
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

  it('accepts an origin only, not secrets, query strings or paths', () => {
    expect(apiOrigin()).toBe('http://127.0.0.1:4000')
    vi.stubEnv('API_INTERNAL_URL', 'https://catalog.example')
    expect(apiOrigin()).toBe('https://catalog.example')
    for (const bad of ['ftp://catalog.example', 'https://user:pass@catalog.example', 'https://catalog.example/path', 'https://catalog.example/?q=x', 'https://catalog.example/#frag']) {
      vi.stubEnv('API_INTERNAL_URL', bad)
      expect(() => apiOrigin()).toThrow('API_INTERNAL_URL must be an HTTP origin')
    }
  })

  it('uses the current published category snapshot and resolves only valid canonical aliases', async () => {
    const fetcher = installFetch()
    expect(await categories()).toMatchObject([root, child])
    expect(await resolveCategory(root.slug)).toMatchObject({ item: root, indexable: true })
    expect(await resolveCategory(root.id)).toMatchObject({ item: root })
    expect(await resolveCategory('old-hardware')).toMatchObject({ item: root, indexable: true })
    await expect(resolveCategory('missing-category')).rejects.toThrow('404')
    await expect(resolveCategory('self')).rejects.toThrow('404')
    await expect(resolveCategory('%2Fprivate')).rejects.toThrow('404')
    expect(fetcher).not.toHaveBeenCalledWith(expect.stringContaining('%2Fprivate'), expect.anything())
  })

  it('sends listing constraints without the selected brand or pagination to category facets', async () => {
    const fetcher = installFetch()
    const facets = await categoryFilters(root.id, { minPrice: '2800000', available: true, brand: 'other', page: 3, attributes: { size: 'small' } })
    expect(facets.brandCounts).toEqual([{ brandId: brand.id, count: 1 }])
    const url = new URL(String(fetcher.mock.calls[0]![0]))
    expect(Object.fromEntries(url.searchParams)).toEqual({ minPrice: '2800000', available: 'true', attributes: '{"size":"small"}' })
  })

  it('keeps editorial and brand data tied to the catalog, discarding malformed FAQ rows', async () => {
    installFetch()
    expect(await brands()).toEqual([brand])
    expect(await categoryEditorial(root.slug)).toEqual({ seoBodyHtml: '<p>راهنما</p>', seoFaq: [{ question: 'سوال', answer: 'جواب' }], guides: [{ slug: 'first', label: 'One' }] })
    expect(await categoryEditorial(child.slug)).toEqual({ seoBodyHtml: null, seoFaq: [], guides: [] })
    expect((await categoryFilters(root.id)).attributes).toEqual([{ code: 'size', name: 'سایز', options: [{ code: 'small', label: 'کوچک' }] }])
    expect(await shopConfig()).toEqual({ sections: [] })
  })

  it('returns exact product and canonical redirect for old URLs retaining only a real variant', async () => {
    installFetch()
    expect(await productForRoute('hinge', {})).toMatchObject({ id: item.id, slug: 'hinge', variants: [{ id: variant.id }] })
    await expect(productForRoute('old-hinge', { variant: variant.id })).rejects.toMatchObject({ digest: expect.stringContaining('/products/hinge?variant=variant-unique') })
    await expect(productForRoute('hinge', { variant: 'stale' }, true)).rejects.toMatchObject({ digest: expect.stringContaining('/products/hinge;') })
    await expect(productForRoute('invalid-canonical', {})).rejects.toThrow('404')
    await expect(productForRoute('missing', {})).rejects.toThrow('404')
    await expect(productForRoute('%2Fprivate', {})).rejects.toThrow('404')
    await expect(productForRoute('unavailable', {})).rejects.toMatchObject({ statusCode: 503 })
  })

  it('rejects mismatched canonical evidence and keeps HTTP failure distinct from missing content', async () => {
    installFetch(url=>url.pathname.endsWith('/products/hinge') && url.pathname.startsWith('/api/v1/discovery/')
      ? data({ indexable: true, canonicalPath: '/products/stale' }) : undefined)
    expect(await eligibility('categories', 'hardware')).toBe(true)
    await expect(eligibility('products', 'hinge')).rejects.toThrow('Public canonical projection mismatch')
    await expect(eligibility('products', 'invalid/slug')).rejects.toThrow('404')
    await expect(publicJson('/api/v1/unknown')).rejects.toThrow('404')
    await expect(publicJson('/api/v1/unavailable')).rejects.toThrow('Public catalog unavailable')
  })

  it('preserves the configured benefits in the server snapshot even without carousels', async () => {
    const benefits = [{ id: 'project', title: 'پروژه', subtitle: 'راهنما', enabled: true, href: '/contact' }]
    installFetch(url => url.pathname.endsWith('/homepage-collections')
      ? data({ config: { version: 2, sections: [], benefits } }) : undefined)
    expect(await homeCatalog()).toMatchObject({ benefits, categories: [root], categoryCollections: [] })
  })

  it('loads only configured home sections and drops missing categories and complements', async () => {
    const fetcher = installFetch()
    expect(await products({ perPage: 8 })).toMatchObject({ items: [{ id: item.id }] })
    const before = fetcher.mock.calls.length
    const home = await homeCatalog()
    const homeRequests = fetcher.mock.calls.slice(before).map(([url]) => new URL(String(url)))
    expect(homeRequests.filter(url => url.pathname.endsWith('/reviews/summaries')).map(url => url.searchParams.get('ids'))).toEqual([item.id])
    expect(home.categories).toMatchObject([root])
    expect(home.categoryCollections).toMatchObject([{ category: root, sortBy: 'BESTSELLING', products: [{ id: item.id }] }, { category: child, sortBy: 'NEWEST', products: [{ id: item.id }] }])
    expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('sortBy=popular'), expect.anything())
    expect(fetcher).not.toHaveBeenCalledWith(expect.stringContaining('categoryId=missing'), expect.anything())
    expect(await complementaryProducts('hinge')).toMatchObject([{ id: item.id }])
    expect(await complementaryProducts('empty')).toEqual([])
    expect(await complementaryProducts('missing')).toEqual([])
  })

  it('fetches the current published hero without identity, with a short deadline and safe fallback', async () => {
    const slide = { id: 'hero-1', title: 'انتخاب دقیق یراق', subtitle: 'راهنمای انتخاب', ctaLabel: 'مشاهده', href: '/search', imageAlt: 'یراق', desktopImage: { url: '/images/hero.webp', width: 1200, height: 600 }, mobileImage: null }
    const timer = vi.spyOn(AbortSignal, 'timeout')
    try {
      const fetcher = installFetch(url => url.pathname.endsWith('/homepage-hero') ? data({ banners: [slide] }) : undefined)
      expect(await homeHero()).toEqual([slide])
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(timer).toHaveBeenCalledWith(500)

      installFetch(() => data({ banners: [] }))
      expect(await homeHero()).toEqual([])
      installFetch(() => data({ banners: [{ title: 'نامعتبر' }] }))
      expect(await homeHero()).toBeNull()
      installFetch(() => Response.json({}, { status: 503 }))
      expect(await homeHero()).toBeNull()
      let aborted = false
      vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => { aborted = true; reject(init.signal!.reason) }, { once: true })
      })))
      expect(await homeHero()).toBeNull()
      expect(aborted).toBe(true)
    } finally { timer.mockRestore() }
  })

  it('uses fixture-only routes without external network and refuses indexability', async () => {
    vi.stubEnv('APP_ENVIRONMENT', 'test')
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'true')
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const fixtureApi = catalogApi()
    expect(fixtureApi.listHomepageProductShelves).toBeUndefined()
    expect(await homeBanners()).toBeNull()
    const fixtureHome = await homeCatalog()
    const fixtureSettings = await fixtureApi.getHomepageCollections()
    expect(fixtureHome.categories.length).toBeGreaterThan(0)
    expect(fixtureHome.categoryCollections.map(collection => collection.category.id)).toEqual(fixtureSettings.sections.map(section => section.categoryId))
    expect(fixtureHome.categoryCollections.length).toBeGreaterThan(0)
    expect(fixtureHome.categoryCollections.every(collection => collection.products.length > 0)).toBe(true)
    expect(await homeHero()).toBeNull()
    expect(await brands()).toEqual(expect.any(Array))
    expect(await eligibility('products', 'hinge')).toBe(false)
    expect(await categoryEditorial('hinges')).toEqual({ seoBodyHtml: null, seoFaq: [], guides: [] })
    expect(await categoryFilters('fixture')).toEqual({ attributes: [], brandCounts: [] })
    const power = await categoryFilters('cat-power', { brand: 'unrelated' })
    expect(power.brandCounts).toContainEqual({ brandId: 'Ronix', count: expect.any(Number) })
    expect(await complementaryProducts('fixture')).toEqual([])
    expect((await shopConfig()).sections.length).toBeGreaterThan(0)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('preserves category IDs during the bounded anonymous server read and fails closed', async () => {
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'false')
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000')
    const banners = [{ id: 'a', afterCategoryId: root.id }]
    installFetch(() => data({ banners }))
    expect(await homeBanners()).toEqual(banners)
    installFetch(() => data({ banners: {} }))
    expect(await homeBanners()).toBeNull()
    installFetch(() => missing())
    expect(await homeBanners()).toBeNull()
  })
})
