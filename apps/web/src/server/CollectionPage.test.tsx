import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CollectionPage } from './CollectionPage'
import * as catalog from './catalog'

const categories = ['concealed-cabinet-hinges', 'drawer-slides', 'cabinet-handles', 'cabinet-legs', 'adhesives', 'cabinet-magnets', 'cabinet-gas-springs', 'cabinet-drawer-locks'].map(slug => ({ id: slug, slug, name: slug, parentId: slug === 'drawer-slides' ? 'cabinet-handles' : null }))
const brand = { id: 'brand', slug: 'brand', name: 'Brand' }

vi.mock('./catalog', () => ({
  categories: async () => categories,
  resolveCategory: async (slug: string) => ({ item: categories.find(item => item.slug === slug) }),
  categoryEditorial: async () => ({ seoBodyHtml: '<p>Category editorial</p>', seoFaq: [{ question: 'Question', answer: 'Answer' }] }),
  categoryFilters: async (id: string) => id === 'adhesives' ? { attributes: [] } : ({ attributes: [], brandCounts: [{ brandId: brand.id, count: 2 }] }),
  brands: async () => [brand, { id: 'other', slug: 'blum', name: 'BLUM' }],
  products: async () => ({ items: [{}], meta: { total: 30, pages: 2 } }),
  eligibility: vi.fn(async () => true),
}))
vi.mock('./seo-pages', () => ({ pageSeo: vi.fn() }))
vi.mock('./structured-data', () => ({ JsonLd: () => null, collectionJsonLd: vi.fn(), breadcrumb: vi.fn(), faqPageJsonLd: vi.fn() }))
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
  it.each([
    ['concealed-cabinet-hinges', ['/blog/cabinet-hinge-buying-guide', '/blog/how-to-choose-soft-close-cabinet-hinges', '/blog/how-many-hinges-per-cabinet-door', '/blog/overlay-vs-inset-cabinet-hinge', '/blog/how-to-install-concealed-cabinet-hinge', '/blog/how-to-adjust-cabinet-hinges', '/blog/cabinet-hinge-door-troubleshooting']],
    ['drawer-slides', ['/blog/drawer-slide-measuring-guide', '/blog/ball-bearing-vs-tandem-drawer-slides', '/blog/drawer-sticking-opening-troubleshooting', '/blog/install-undermount-drawer-slides']],
    ['cabinet-legs', ['/blog/cabinet-leg-height-toe-kick-installation', '/blog/replace-broken-cabinet-leg']],
    ['adhesives', ['/blog/cabinet-mdf-adhesive-guide', '/blog/instant-123-vs-wood-glue', '/blog/silicone-vs-polyurethane-sealant']],
    ['cabinet-gas-springs', ['/blog/cabinet-lift-selection-guide']],
    ['cabinet-drawer-locks', ['/blog/replace-cabinet-drawer-lock']],
    ['cabinet-magnets', ['/blog/cabinet-magnet-buying-guide', '/blog/linear-vs-butterfly-cabinet-magnet', '/blog/push-to-open-cabinet-door-troubleshooting']],
  ] as const)('renders crawlable links for %s between pagination and editorial', async (slug, hrefs) => {
    const html = await render(slug)
    const document = new DOMParser().parseFromString(html, 'text/html')
    const section = document.querySelector('section[aria-labelledby="category-guides-title"]')!
    expect(section.previousElementSibling?.getAttribute('aria-label')).toBe('صفحه‌بندی کالاها')
    expect(section.nextElementSibling?.textContent).toBe('Category editorial')
    expect(Array.from(section.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual(hrefs)
    expect(section.querySelector('a[rel~="nofollow"]')).toBeNull()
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
