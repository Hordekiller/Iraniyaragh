import { afterEach, describe, expect, it, vi } from 'vitest'
import { metadataFor, publicOrigin, pageNumber, hasNonPageQuery, validSlug, decodedRouteSlug, entityPath } from './policy'
import { breadcrumb, collectionJsonLd, faqPageJsonLd, organizationJsonLd, websiteJsonLd, plainDescription, productJsonLd, JsonLd, webpageJsonLd } from './structured-data'
import { categoryAncestors } from './category-ancestors'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CatalogProduct, CatalogCategory } from '../services/catalog/types'
import { checkPage } from '../../../../.github/scripts/seo-page-check.mjs'

afterEach(() => vi.unstubAllEnvs())
const origin = 'https://iraniyaragh.com'
const setup = () => { vi.stubEnv('PUBLIC_WEB_ORIGIN', origin); vi.stubEnv('APP_ENVIRONMENT', 'production') }
const item: CatalogProduct = { id: 'isolated-test', slug: 'test-hinge', name: 'لولای آزمایشی', brand: 'برند آزمایشی', category: null, image: '', media: [], variants: [{ id: 'v', sku: 'TEST-HINGE', title: null, attributes: [], price: { amount: '9007199254740993', currency: 'IRR' }, stockStatus: 'UNKNOWN' }], description: '<h2>راهنمای نصب</h2><p>فقط آزمایشی</p>', price: { amount: '9007199254740993', currency: 'IRR' }, oldPrice: null, stockStatus: 'UNKNOWN', rating: null, reviews: 0, badge: null }
function singleProduct(schema: ReturnType<typeof productJsonLd>) {
  if (!schema || !('offers' in schema)) throw new Error('Expected a priced Product')
  return schema
}

describe('public URL and indexing policy', () => {
  it('accepts only the configured HTTPS apex origin in production', () => {
    expect(publicOrigin({ NODE_ENV: 'production', PUBLIC_WEB_ORIGIN: origin })).toBe(origin)
    for (const value of [undefined, 'http://iraniyaragh.com', 'https://www.iraniyaragh.com', origin+'/', origin+'/admin', origin+'?host=evil.test', 'https://user:password@iraniyaragh.com', 'https://iraniyaragh.com:444', 'javascript:alert(1)', 'https://127.0.0.1', 'https://foo.internal']) expect(() => publicOrigin({ NODE_ENV: 'production', PUBLIC_WEB_ORIGIN: value })).toThrow()
  })
  it('has self canonicals for pagination while filtered or nonproduction pages cannot index', () => {
    setup()
    expect(metadataFor({ title: 'ابزار', description: 'تست', path: '/catalog?page=2' })).toMatchObject({ alternates: { canonical: origin+'/catalog?page=2' }, robots: { index: true, follow: true } })
    expect(metadataFor({ title: 'ابزار', description: 'تست', path: '/catalog', indexable: false }).robots).toEqual({ index: false, follow: true })
    vi.stubEnv('APP_ENVIRONMENT', 'staging')
    expect(metadataFor({ title: 'ابزار', description: 'تست', path: '/catalog' }).robots).toEqual({ index: false, follow: false })
    expect(pageNumber({})).toBe(1); expect(pageNumber({ page: '2' })).toBe(2)
    for (const page of ['0', '-1', '01', '1.2', '9999999', ['1','2']]) expect(pageNumber({ page })).toBeNull()
    expect(hasNonPageQuery({ page: '2' })).toBe(false); expect(hasNonPageQuery({ sort: 'price' })).toBe(true)
  })
  it('preserves valid Persian slugs and rejects ambiguous path injection', () => {
    expect(entityPath('products', 'لولای-کابینت')).toBe('/products/'+encodeURIComponent('لولای-کابینت'))
    expect(validSlug('لولای-کابینت')).toBe(true); expect(validSlug('a'.repeat(250))).toBe(true)
    for (const value of ['a'.repeat(251), '', '../cart', '%2fadmin', 'a/b', 'a?b', '-a', 'a--b']) expect(validSlug(value)).toBe(false)
    expect(decodedRouteSlug(encodeURIComponent('امیت'))).toBe('امیت')
    expect(decodedRouteSlug('امیت')).toBe('امیت')
    for (const value of ['%25D8%25A7', '%2Fadmin', '%252Fadmin', '%', 'a%3Fb', '../cart']) expect(decodedRouteSlug(value)).toBeNull()
  })
})
describe('share metadata and site structured data', () => {
  it('keeps one store suffix across Persian and Arabic spelling and applies reviewed social overrides', () => {
    setup()
    const result = metadataFor({ title: 'لولا | ايراني يراق', description: 'توضیح اصلی', ogTitle: 'عنوان اجتماعی', ogDescription: 'توضیح اجتماعی', path: '/categories/hinges' })
    expect(result.title).toBe('لولا | ايراني يراق')
    expect(result.description).toBe('توضیح اصلی')
    expect(result.openGraph).toMatchObject({ title: 'عنوان اجتماعی', description: 'توضیح اجتماعی' })
    expect(result.twitter).toMatchObject({ title: 'عنوان اجتماعی', description: 'توضیح اجتماعی' })
  })
  it('falls back to the brand mark for og/twitter images and prefers a real page image', () => {
    setup()
    const plain = metadataFor({ title: 'ابزار', description: 'تست', path: '/catalog' })
    expect(plain.openGraph).toMatchObject({ images: [{ url: origin + '/brand/wordmark-print.png?v=20261104', width: 1086, height: 370, alt: 'ایرانی یراق' }], locale: 'fa_IR' })
    expect(plain.twitter).toMatchObject({ card: 'summary' })
    const rich = metadataFor({ title: 'لولا', description: 'تست', path: '/products/x', image: { url: 'https://cdn.test/a.webp', width: 1200, height: 800, alt: 'لولای کابینت' } })
    expect(rich.openGraph).toMatchObject({ images: [{ url: 'https://cdn.test/a.webp', width: 1200, height: 800, alt: 'لولای کابینت' }] })
    expect(rich.twitter).toMatchObject({ card: 'summary_large_image' })
  })
  it('emits linked Organization/WebSite nodes without invented contact data or SearchAction', () => {
    setup()
    expect(organizationJsonLd()).toMatchObject({ '@type': 'Organization', '@id': origin + '/#organization' })
    expect(organizationJsonLd()).not.toHaveProperty('contactPoint')
    expect(organizationJsonLd().hasMerchantReturnPolicy).toEqual({ '@type': 'MerchantReturnPolicy', merchantReturnLink: origin + '/help/returns-support' })
    expect(websiteJsonLd()).toMatchObject({ '@type': 'WebSite', inLanguage: 'fa-IR', publisher: { '@id': origin + '/#organization' } })
    expect(websiteJsonLd()).not.toHaveProperty('potentialAction')
  })
  it('lists the visible collection products with page-aware positions', () => {
    setup()
    const schema = collectionJsonLd({ name: 'لولا', path: '/categories/hinge?page=2', products: [{ slug: 'a', name: 'الف' }, { slug: 'b', name: 'ب' }], offset: 24 })
    expect(schema.mainEntity?.itemListElement.map(entry => entry.position)).toEqual([25, 26])
    expect(schema.mainEntity?.itemListElement[0]?.url).toBe(origin + '/products/a')
    expect(collectionJsonLd({ name: 'خالی', path: '/catalog', products: [], offset: 0 })).not.toHaveProperty('mainEntity')
  })
  it('serializes FAQ answers safely as matching visible text', () => {
    setup()
    const faq = faqPageJsonLd('/categories/hinges', [{ question: 'این لولا مناسب چه کاری است؟', answer: '</script><script>alert(1)</script>' }])
    const html = renderToStaticMarkup(JsonLd({ data: faq }))
    expect(html).not.toContain('</script><script>')
    expect(faq.mainEntity[0]?.acceptedAnswer.text).toBe('</script><script>alert(1)</script>')
  })
})
describe('truthful server structured data', () => {
  it('links the product seller to the configured store and passes the production SEO contract', () => {
    setup()
    const schema = productJsonLd(item)
    expect(singleProduct(schema).offers.seller).toMatchObject({ '@type': 'Organization', '@id': origin + '/#organization', name: 'ایرانی یراق', url: origin + '/' })
    const url = origin + '/products/test-hinge'
    const data = [schema, breadcrumb([{ name: 'خانه', path: '/' }, { name: item.name, path: '/products/test-hinge' }])]
    const html = `<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <title>${item.name} | ایرانی یراق</title><meta name="description" content="مشخصات و قیمت لولای آزمایشی برای بررسی داده‌های ساختاریافتهٔ فروشگاه.">
      <link rel="canonical" href="${url}"><meta property="og:title" content="${item.name}"><meta property="og:description" content="مشخصات کالا">
      <meta property="og:url" content="${url}"><meta property="og:image" content="${origin}/brand/wordmark-print.png"><meta property="og:locale" content="fa_IR">
      <meta property="og:site_name" content="ایرانی یراق"><meta property="og:type" content="website"><meta name="twitter:card" content="summary">
      </head><body><h1>${item.name}</h1>${renderToStaticMarkup(JsonLd({ data }))}</body></html>`
    expect(checkPage(html, { url, origin, kind: 'product', allowNoindex: false }).filter(issue => issue.level === 'error')).toEqual([])
    vi.stubEnv('PUBLIC_WEB_ORIGIN', 'https://shop.example.org')
    expect(singleProduct(productJsonLd(item)).offers.seller).toMatchObject({ '@id': 'https://shop.example.org/#organization', url: 'https://shop.example.org/' })
  })
  it('adds rating markup only from approved reviews, keeps the canonical seller and serializes hostile text safely', () => {
    setup()
    const reviews = {
      summary: { count: 1, average: 5, counts: [0, 0, 0, 0, 1] as [number, number, number, number, number] },
      items: [{ id: 'r', rating: 5, title: null, body: 'x</script><script>alert(1)</script>', authorName: 'احمد ر.', verifiedPurchase: true as const, publishedAt: '2026-11-01T10:00:00.000Z', staffReply: null, staffRepliedAt: null }],
      meta: { page: 1, pages: 1, total: 1, perPage: 10 },
    }
    const schema = productJsonLd(item, reviews)
    expect(schema).toMatchObject({ aggregateRating: { ratingValue: 5, reviewCount: 1 }, offers: { seller: { '@id': origin + '/#organization' } } })
    expect(renderToStaticMarkup(JsonLd({ data: schema }))).not.toContain('</script><script>')
    expect(productJsonLd(item, null)).not.toHaveProperty('aggregateRating')
  })
  it('keeps integer IRR precision and omits unknown inventory and invented review evidence', () => {
    setup(); const schema = productJsonLd(item)
    singleProduct(schema)
    expect(schema).toMatchObject({ name: item.name, sku: 'TEST-HINGE', url: origin+'/products/test-hinge', offers: { price: '9007199254740993', priceCurrency: 'IRR' } })
    expect(singleProduct(schema).offers).not.toHaveProperty('availability'); expect(schema).not.toHaveProperty('aggregateRating'); expect(schema).not.toHaveProperty('review')
    expect(productJsonLd({ ...item, variants: [item.variants[0], { ...item.variants[0], id: 'v2' }] })).toMatchObject({ sku: 'TEST-HINGE', offers: { price: '9007199254740993' } })
    const outOfStock = productJsonLd({ ...item, variants: [{ ...item.variants[0], stockStatus: 'OUT_OF_STOCK' }] })
    expect(singleProduct(outOfStock).offers).toMatchObject({ availability: 'https://schema.org/OutOfStock' })
  })
  it('describes the default visible in-stock variant rather than a cheaper unavailable SKU', () => {
    setup()
    const schema = productJsonLd({ ...item, price: { amount: '100', currency: 'IRR' }, variants: [
      { ...item.variants[0], sku: 'UNAVAILABLE-TEST', price: { amount: '100', currency: 'IRR' }, stockStatus: 'OUT_OF_STOCK' },
      { ...item.variants[0], id: 'v2', sku: 'AVAILABLE-TEST', price: { amount: '9007199254740993', currency: 'IRR' }, stockStatus: 'LOW_STOCK' },
    ] })
    expect(schema).toMatchObject({ sku: 'AVAILABLE-TEST', offers: { '@type': 'Offer', price: '9007199254740993', priceCurrency: 'IRR', availability: 'https://schema.org/InStock' } })
    expect(schema).not.toHaveProperty('aggregateRating')
    expect(schema).not.toHaveProperty('hasVariant')
  })
  it('emits one ProductGroup with distinct sellable variants and one shared brand', () => {
    setup()
    const axis = (code: string) => [{ attributeCode: 'size', attributeName: 'اندازه', optionCode: code, optionLabel: code, isVariantAxis: true }]
    const grouped = { ...item, variants: [
      { ...item.variants[0], id: 'small', sku: 'TEST-S', attributes: axis('کوچک') },
      { ...item.variants[0], id: 'large', sku: 'TEST-L', attributes: axis('بزرگ') },
    ] }
    const schema = productJsonLd(grouped)
    if (!schema || !('hasVariant' in schema)) throw new Error('Expected a ProductGroup')
    expect(schema).toMatchObject({ '@type': 'ProductGroup', brand: { name: item.brand }, productGroupID: item.id })
    expect(schema).not.toHaveProperty('offers')
    expect(schema.hasVariant).toHaveLength(2)
    for (const child of schema.hasVariant) {
      expect(child).not.toHaveProperty('brand')
      expect(child?.description).toBe('راهنمای نصب فقط آزمایشی')
      expect(child?.offers.seller).toMatchObject({ '@id': origin + '/#organization', url: origin + '/' })
    }
    expect(schema.hasVariant.map(child => child?.sku)).toEqual(['TEST-S', 'TEST-L'])
  })
  it('keeps one identical canonical ProductGroup on the base and each selected legacy size URL', () => {
    setup()
    const axis = (code: string) => [{ attributeCode: 'size', attributeName: 'سایز/طول', optionCode: code, optionLabel: code, isVariantAxis: false }]
    const variants = [
      { ...item.variants[0], id: 'legacy-small', sku: 'LEGACY-S', attributes: axis('۲۰ سانت'), stockStatus: 'IN_STOCK' as const },
      { ...item.variants[0], id: 'legacy-large', sku: 'LEGACY-L', attributes: axis('۶۰ سانت'), stockStatus: 'OUT_OF_STOCK' as const },
    ]
    const grouped = { ...item, variants }
    const schema = productJsonLd(grouped)
    const canonical = origin + '/products/' + item.slug
    expect(schema).toMatchObject({
      '@type': 'ProductGroup', url: canonical, variesBy: ['https://schema.org/size'],
      hasVariant: [
        { sku: 'LEGACY-S', url: canonical + '?variant=legacy-small', offers: { availability: 'https://schema.org/InStock' } },
        { sku: 'LEGACY-L', url: canonical + '?variant=legacy-large', offers: { availability: 'https://schema.org/OutOfStock' } },
      ],
    })
    expect(productJsonLd(grouped, null, 'legacy-small')).toEqual(schema)
    expect(productJsonLd(grouped, null, 'legacy-large')).toEqual(schema)
    expect(schema).not.toHaveProperty('offers')
  })
  it('keeps merchant descriptions present and bounded for empty and long product copy', () => {
    setup()
    const axis = (code: string) => [{ attributeCode: 'size', attributeName: 'اندازه', optionCode: code, optionLabel: code, isVariantAxis: true }]
    const variants = [
      { ...item.variants[0], id: 'small', sku: 'TEST-S', attributes: axis('کوچک') },
      { ...item.variants[0], id: 'large', sku: 'TEST-L', attributes: axis('بزرگ') },
    ]
    const empty = productJsonLd({ ...item, variants, description: null })
    if (!empty || !('hasVariant' in empty)) throw new Error('Expected a ProductGroup')
    expect(empty.description).toContain(item.name)
    expect(empty.hasVariant.every(child => Boolean(child?.description))).toBe(true)

    const long = productJsonLd({ ...item, variants, description: `<p>${'پایه کابینت قابل تنظیم. '.repeat(300)}</p>` })
    if (!long || !('hasVariant' in long)) throw new Error('Expected a ProductGroup')
    expect([...(long.description ?? '')].length).toBeLessThanOrEqual(1500)
    expect(long.hasVariant.every(child => Boolean(child?.description))).toBe(true)

    const excerpt = 'ی'.repeat(319) + '🛠'
    const unicode = productJsonLd({ ...item, variants, description: `<p>${excerpt} ادامه توضیحات</p>` })
    if (!unicode || !('hasVariant' in unicode)) throw new Error('Expected a ProductGroup')
    expect(unicode.hasVariant.map(child => child?.description)).toEqual([excerpt, excerpt])
  })
  it('never emits an incomplete Product or a fabricated free offer for a missing price', () => {
    setup()
    expect(productJsonLd({ ...item, variants: [] })).toBeNull()
    expect(productJsonLd({ ...item, priceAvailable: false })).toBeNull()
    for (const amount of ['-1', '1.25', '', 'NaN', '1e6']) {
      expect(productJsonLd({ ...item, variants: [{ ...item.variants[0], price: { amount, currency: 'IRR' } }] })).toBeNull()
    }
    expect(productJsonLd({ ...item, variants: [{ ...item.variants[0], price: { amount: '0', currency: 'IRR' } }] })).toMatchObject({ offers: { price: '0' } })
  })
  it('embeds customer-controlled text without executable script boundaries', () => {
    setup(); const attack = '</script><img src=x onerror=alert(1)>'
    const html = renderToStaticMarkup(JsonLd({ data: { name: attack } }))
    expect(html.match(/<script/g)).toHaveLength(1); expect(html).not.toContain('<img')
    expect(JSON.parse(html.replace(/^.*?>/, '').replace(/<\/script>$/, '')).name).toBe(attack)
    expect(plainDescription('<style>bad</style><h2>راهنما &amp; نصب</h2><script>bad()</script><p>۱ &lt; ۲</p>')).toBe('راهنما & نصب ۱ < ۲')
  })
  it('publishes ordered hierarchy and stops malformed cycles', () => {
    setup()
    const make = (id: string, parentId: string | null): CatalogCategory => ({ id, parentId, slug: id, name: id, productCount: 1, image: '' })
    const nodes = [make('root', null), make('parent', 'root'), make('leaf', 'parent')]
    expect(categoryAncestors(nodes, 'leaf').map(node => node.id)).toEqual(['root', 'parent'])
    expect(categoryAncestors([make('root','leaf'), ...nodes.slice(1)], 'leaf').map(node => node.id)).toEqual(['root','parent'])
    expect(breadcrumb([{ name: 'خانه', path: '/' }, { name: 'کالا', path: '/products/test-hinge' }])).toMatchObject({ itemListElement: [{ position: 1, item: origin+'/' }, { position: 2, item: origin+'/products/test-hinge' }] })
  })
})


describe('document identity and search preview controls', () => {
  it('links contact and about documents to the verified store without inventing business details', () => {
    setup()
    for (const type of ['ContactPage', 'AboutPage'] as const) {
      const data = webpageJsonLd({ type, title: 'فروشگاه', description: 'اطلاعات فروشگاه', path: '/contact' })
      expect(data).toMatchObject({ '@type': type, url: origin + '/contact', mainEntity: { '@id': origin + '/#organization' }, isPartOf: { '@id': origin + '/#website' } })
      expect(data).not.toHaveProperty('openingHours')
      expect(data).not.toHaveProperty('aggregateRating')
    }
  })
  it('allows rich previews only on indexable production documents', () => {
    setup()
    expect(metadataFor({ title: 't', description: 'd', path: '/' }).robots).toMatchObject({ googleBot: { 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 } })
    expect(metadataFor({ title: 't', description: 'd', path: '/', indexable: false }).robots).not.toHaveProperty('googleBot')
    vi.stubEnv('APP_ENVIRONMENT', 'staging')
    expect(metadataFor({ title: 't', description: 'd', path: '/' }).robots).not.toHaveProperty('googleBot')
  })
})
