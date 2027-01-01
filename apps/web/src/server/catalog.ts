import 'server-only'
import { cache } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import type { CategoryEditorial, CategoryGuideLink, HighlightPublicGroup, HomepageBannerPublic, BrandListResponse, BrandSummary, ProductComplementsResponse, ShopPublicConfig, ShopPublicResponse } from '@iranyaragh/contracts'
import { CatalogFixtureClient } from '../services/catalog/fixtures'
import { fixtureAllProducts } from '../services/catalog/fixture-data'
import type { CatalogApi, CatalogQuery } from '../services/catalog/types'
import { appendProductFilters, CatalogHttpClient } from '../services/catalog/http'
import { CatalogError } from '../services/catalog/errors'
import { requestedCatalogVariant, variantUrl } from '../services/catalog/variants'
import { homepageRootCategories } from '../services/catalog/homepage-categories'
import { decodedRouteSlug, entityPath, validSlug, type SearchParams } from './policy'

export function apiOrigin() {
  const url = new URL(process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000')
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('API_INTERNAL_URL must be an HTTP origin')
  return url.origin
}
/** Public requests never forward cookies, session tokens or identity. No stale commerce HTML is cached. */
const publicFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(8_000) })
function isolatedFixture() { return process.env.APP_ENVIRONMENT === 'test' && process.env.NEXT_PUBLIC_FIXTURE_CATALOG === 'true' }
export function catalogApi(): CatalogApi { return isolatedFixture() ? new CatalogFixtureClient({ delayMs: 0 }) : new CatalogHttpClient({ baseUrl: apiOrigin(), fetch: publicFetch }) }
export const categories = cache(() => catalogApi().listCategories())
/** Resolve both public category route families against the same current catalog snapshot. */
export const resolveCategory = cache(async (routeSlug: string) => {
  const slug = decodedRouteSlug(routeSlug)
  if (slug === null) notFound()
  const published = await categories()
  let item = published.find(category => category.slug === slug || category.id === slug)
  if (!item) {
    const alias = await publicJson<{ data: { slug: string } }>(`/api/v1/catalog/categories/aliases/${encodeURIComponent(slug)}`)
    if (!validSlug(alias.data.slug) || alias.data.slug === slug) notFound()
    item = published.find(category => category.slug === alias.data.slug)
  }
  if (!item) notFound()
  return { item, indexable: await eligibility('categories', item.slug) }
})
export const categoryEditorial = cache(async (slug: string): Promise<CategoryEditorial<CategoryGuideLink>> => {
  if (isolatedFixture()) return { seoBodyHtml: null, seoFaq: [], guides: [] }
  const result = (await publicJson<{ data: { seoBodyHtml: string | null; seoFaq: unknown; guides?: unknown } }>(`/api/v1/catalog/categories/${encodeURIComponent(slug)}/seo`)).data
  const faq = Array.isArray(result.seoFaq) ? result.seoFaq.filter((entry): entry is { question: string; answer: string } => typeof entry === 'object' && entry !== null && typeof entry.question === 'string' && typeof entry.answer === 'string').slice(0, 12) : []
  const links = new Map<string, CategoryGuideLink>()
  if (Array.isArray(result.guides)) {
    for (const guide of result.guides) {
      if (typeof guide?.slug !== 'string' || !validSlug(guide.slug) || typeof guide.label !== 'string' || !guide.label.trim() || links.has(guide.slug)) continue
      links.set(guide.slug, { slug: guide.slug, label: guide.label.trim() })
    }
  }
  return { seoBodyHtml: result.seoBodyHtml, seoFaq: faq, guides: [...links.values()] }
})
export const brands = cache(async (): Promise<BrandSummary[]> => isolatedFixture() ? [...new Set(fixtureAllProducts.map(item => item.brand).filter((name): name is string => !!name))].map(name => ({ id: name, name, slug: name.toLowerCase(), productCount: 0 })) : (await publicJson<BrandListResponse>('/api/v1/catalog/brands')).data.items)
export const products = cache(async (query: Parameters<ReturnType<typeof catalogApi>['listProducts']>[0]) => catalogApi().listProducts(query))
const resolveProduct = cache(async (slug: string) => {
  const decodedSlug = decodedRouteSlug(slug)
  if (decodedSlug === null) notFound()
  try {
    const value = await catalogApi().getProductBySlug(decodedSlug)
    if (!validSlug(value.slug)) notFound()
    return { item: value, requestedSlug: decodedSlug }
  } catch (error) {
    if (error instanceof CatalogError && error.statusCode === 404) notFound()
    throw error
  }
})
export async function productForRoute(slug: string, query: SearchParams, legacy = false) {
  const { item, requestedSlug } = await resolveProduct(slug)
  if (legacy || item.slug !== requestedSlug) {
    const path = entityPath('products', item.slug)
    const selected = requestedCatalogVariant(item.variants, query.variant)
    permanentRedirect(selected ? variantUrl(path, selected.id) : path)
  }
  return item
}
export async function publicJson<T>(path: string): Promise<T> {
  const response = await publicFetch(`${apiOrigin()}${path}`, { headers: { Accept: 'application/json' } })
  if (response.status === 404) notFound()
  if (!response.ok) throw new Error('Public catalog unavailable')
  return response.json() as Promise<T>
}
export const eligibility = cache(async (kind: 'products' | 'categories' | 'brands', slug: string) => {
  if (!validSlug(slug)) notFound()
  if (isolatedFixture()) return false
  const result = await publicJson<{ data: { indexable: boolean; canonicalPath: string } }>(`/api/v1/discovery/catalog/${kind}/${encodeURIComponent(slug)}`)
  if (result.data.canonicalPath !== entityPath(kind, slug)) throw new Error('Public canonical projection mismatch')
  return result.data.indexable
})
export const homeCatalog = cache(async () => {
  const api = catalogApi()
  const [allCategories, settings] = await Promise.all([categories(), api.getHomepageCollections()])
  const sections = settings.sections.flatMap(section => {
    const category = allCategories.find(item => item.id === section.categoryId)
    return category ? [{ category, sortBy: section.sortBy }] : []
  })
  const queries: CatalogQuery[] = sections.map(section => ({
    categoryId: section.category.id, sortBy: section.sortBy === 'BESTSELLING' ? 'popular' : 'newest', perPage: 8,
  }))
  const results = api.listHomepageProductShelves
    ? await api.listHomepageProductShelves(queries)
    : await Promise.all(queries.map(query => api.listProducts(query)))
  const collections = sections.map((section, index) => ({ ...section, products: results[index]!.items }))
  return { categories: homepageRootCategories(allCategories), categoryCollections: collections, ...(settings.benefits !== undefined ? { benefits: settings.benefits } : {}) }
})

export const shopConfig = cache(async (): Promise<ShopPublicConfig> => {
  if (isolatedFixture()) return { hero: [], banners: [], categoryIds: [], brandIds: [], sections: [
    ['categories', 'دسته‌بندی کالاها'], ['offers', 'پیشنهادهای ویژه'], ['bestsellers', 'پرفروش‌ها'], ['newest', 'تازه رسیده‌ها'], ['brands', 'خرید بر پایهٔ برند'], ['campaigns', 'جشنواره‌های فعال'], ['recent', 'بازدیدهای اخیر شما'],
  ].map(([kind, title]) => ({ id: kind!, kind: kind as ShopPublicConfig['sections'][number]['kind'], title: title!, description: '', enabled: true, limit: 8, categoryId: null, productIds: [] })) }
  return (await publicJson<ShopPublicResponse>('/api/v1/catalog/shop')).data.config
})

type CategoryFacets = {
  attributes: Array<{code: string; name: string; options: Array<{code: string; label: string}>}>
  brandCounts?: Array<{brandId: string; count: number}>
}
export async function categoryFilters(categoryId: string, filters: CatalogQuery = {}): Promise<CategoryFacets> {
  if (isolatedFixture()) {
    const counts = new Map<string, number>()
    const client = catalogApi()
    let page = 1
    for (;;) {
      const result = await client.listProducts({ ...filters, categoryId, brand: undefined, page, perPage: 100 })
      for (const item of result.items) if (item.brand) counts.set(item.brand, (counts.get(item.brand) ?? 0) + 1)
      if (page++ >= result.meta.pages) break
    }
    return { attributes: [], brandCounts: Array.from(counts, ([brandId, count]) => ({ brandId, count })) }
  }
  const params = new URLSearchParams()
  appendProductFilters(params, filters)
  const path = `/api/v1/catalog/categories/${encodeURIComponent(categoryId)}/filters`
  return (await publicJson<{data: CategoryFacets}>(params.size ? path + '?' + params : path)).data
}

// Optional merchandising should never make the main product unavailable.
export const complementaryProducts = cache(async (slug: string) => {
  if (isolatedFixture()) return [];
  try {
    const { data: { items } } = await publicJson<ProductComplementsResponse>(
      `/api/v1/catalog/products/${encodeURIComponent(slug)}/complements`,
    );
    if (!items.length) return [];
    const result = await products({ ids: items.map(item => item.id), perPage: items.length });
    const byId = new Map(result.items.map(item => [item.id, item]));
    return items.flatMap(item => {
      const product = byId.get(item.id);
      return product ? [product] : [];
    });
  } catch {
    return [];
  }
});

export const homeBanners = cache(async (): Promise<HomepageBannerPublic[] | null> => {
  if (isolatedFixture()) return null
  try {
    const api = new CatalogHttpClient({ baseUrl: apiOrigin(), fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(500) }) })
    const banners = await api.getHomepageBanners()
    return Array.isArray(banners) ? banners : null
  } catch { return null }
})

/** The initial H1 and LCP image use the current published hero. A short bounded
 * read runs alongside the required catalog, never waits for the normal 8s timeout,
 * and never forwards identity. null distinguishes failure from an intentional []. */
export const homeHero = cache(async (): Promise<HomepageBannerPublic[] | null> => {
  if (isolatedFixture()) return null
  try {
    const api = new CatalogHttpClient({ baseUrl: apiOrigin(), fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(500) }) })
    return await api.getHomepageHero()
  } catch { return null }
})

/** Optional, bounded, uncached merchandising projection. Streamed independently
 * of required homepage catalog/metadata; never forwards customer identity. */
export const homeHighlights = cache(async (): Promise<HighlightPublicGroup[]> => {
  if (isolatedFixture()) return []
  try {
    const api = new CatalogHttpClient({ baseUrl: apiOrigin(), fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(1500) }) })
    // The adapter already checks the upstream array and returns [] for malformed data.
    return await api.getHomepageHighlights()
  } catch { return [] }
})
