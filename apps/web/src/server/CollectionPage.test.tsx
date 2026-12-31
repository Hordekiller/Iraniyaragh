import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CollectionPage, collectionMetadata } from './CollectionPage'
import * as catalog from './catalog'

const categories = ['new-category', 'drawer-slides', 'cabinet-handles', 'adhesives'].map(slug => ({ id: slug, slug, name: slug, seoIntro: 'معرفی دسته', parentId: slug === 'drawer-slides' ? 'cabinet-handles' : null }))
const brand = { id: 'brand', slug: 'brand', name: 'Brand' }

vi.mock('./catalog', () => ({
  categories: async () => categories,
  resolveCategory: async (slug: string) => ({ item: categories.find(item => item.slug === slug) }),
  categoryEditorial: async (slug: string) => ({ guides: slug === 'cabinet-handles' ? [] : [{ slug: 'راهنما', label: 'راهنمای فارسی' }, { slug: 'another', label: 'A & B' }], seoBodyHtml: '<p>Category editorial</p>', seoFaq: [{ question: 'Question', answer: 'Answer' }] }),
  categoryFilters: async (id: string) => id === 'adhesives' ? { attributes: [] } : ({ attributes: [], brandCounts: [{ brandId: brand.id, count: 2 }] }),
  brands: async () => [brand, { id: 'other', slug: 'blum', name: 'BLUM' }],
  products: async () => ({ items: [{ slug: 'item', name: 'Item' }], meta: { total: 30, pages: 2 } }),
  eligibility: vi.fn(async () => true),
}))
vi.mock('./seo-pages', () => ({ pageSeo: vi.fn() }))
vi.mock('../components/product/ProductGrid', () => ({ ProductGrid: () => <div>Product grid</div> }))
vi.mock('../components/catalog/CategoryChips', () => ({ CategoryChips: () => null }))
vi.mock('../components/catalog/CategoryGrid', () => ({ CategoryGrid: () => null }))

async function render(slug: string, query = {}, kind: 'categories' | 'brands' = 'categories') {
  return renderToStaticMarkup(await CollectionPage({ kind, slug, query }))
}

it('limits category brands to eligible products and keeps a selected zero-count option removable', async () => {
  const html = await render('drawer-slides', { page: '2' })
  expect(html).toContain('Brand (۲)')
  expect(html).not.toContain('BLUM')
  expect(await render('drawer-slides', { brand: 'blum' })).toContain('BLUM (۰)')
  expect(await render('adhesives')).toContain('BLUM')
  const catalog = renderToStaticMarkup(await CollectionPage({ kind: 'catalog', query: {} }))
  expect(catalog).toContain('BLUM')
})

it('keeps the home breadcrumb crawlable and retains the category trail', async () => {
  const parser = new DOMParser()
  const catalogHtml = renderToStaticMarkup(await CollectionPage({ kind: 'catalog', query: {} }))
  const catalogNav = parser.parseFromString(catalogHtml, 'text/html').querySelector('nav[aria-label="مسیر صفحه"]')!
  expect(Array.from(catalogNav.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(['/'])
  expect(catalogNav.querySelector('[aria-current="page"]')?.textContent).toBe('همهٔ کالاها')

  const categoryNav = parser.parseFromString(await render('drawer-slides'), 'text/html').querySelector('nav[aria-label="مسیر صفحه"]')!
  expect(Array.from(categoryNav.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(['/', '/categories', '/categories/cabinet-handles'])
})

describe('category guide links', () => {
  it.each(['new-category', 'drawer-slides'])('renders ordered crawlable links for %s between pagination and editorial', async slug => {
    const hrefs = [`/blog/${encodeURIComponent('راهنما')}`, '/blog/another']
    const html = await render(slug)
    const document = new DOMParser().parseFromString(html, 'text/html')
    const section = document.querySelector('section[aria-labelledby="category-guides-title"]')!
    expect(section.previousElementSibling?.getAttribute('aria-label')).toBe('صفحه‌بندی کالاها')
    expect(section.nextElementSibling?.textContent).toBe('Category editorial')
    expect(Array.from(section.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(hrefs)
    expect(section.querySelector('a[rel~="nofollow"]')).toBeNull()
    expect(Array.from(section.querySelectorAll('a'), a => a.textContent)).toEqual(['راهنمای فارسی', 'A & B'])
    expect(html).toContain('معرفی دسته')
    expect(html).toContain('FAQPage')
    expect(html).toContain('CollectionPage')
    expect(html).toContain('BreadcrumbList')
    const metadata = await collectionMetadata('categories', slug, {})
    expect(metadata.alternates?.canonical).toMatch(new RegExp(`/categories/${slug}$`))
    expect(metadata.title).toContain(slug)
  })

  it('omits guide links on filtered, paginated, unrelated, brand and non-indexable pages', async () => {
    const slug = 'drawer-slides'
    for (const html of [await render(slug, { brand: 'brand' }), await render(slug, { page: '2' }), await render('cabinet-handles'), await render('brand', {}, 'brands')]) {
      expect(html).not.toContain('category-guides-title')
    }
    vi.mocked(catalog.eligibility).mockResolvedValueOnce(false)
    expect(await render(slug)).not.toContain('category-guides-title')
  })
})

it('submits toman as IRR and keeps bookmarked rial bounds unchanged', async () => {
  const products = vi.spyOn(catalog, 'products')
  const html = await render('drawer-slides', { minPriceToman: '۲۸۰۰۰۰' })
  expect(html).toContain('name="minPriceToman"')
  expect(products).toHaveBeenLastCalledWith(expect.objectContaining({ minPrice: '2800000' }))
  expect(await render('brand', { maxPrice: '280001' }, 'brands')).toContain('name="maxPrice"')
  expect(products).toHaveBeenLastCalledWith(expect.objectContaining({ maxPrice: '280001' }))
})

it('offers an accessible correction without querying products or showing an empty result', async () => {
  const products = vi.spyOn(catalog, 'products').mockClear()
  const html = await render('drawer-slides', { minPriceToman: '۱.۵', page: '2' })
  expect(products).not.toHaveBeenCalled()
  expect(html).toContain('aria-describedby="catalog-price-error"')
  expect(html).toContain('value="۱.۵"')
  expect(html).not.toContain('کالایی با این شرایط یافت نشد')
})
