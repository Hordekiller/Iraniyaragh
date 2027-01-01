import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
import About, { generateMetadata as aboutMeta } from './about/page'
import Contact, { generateMetadata as contactMeta } from './contact/page'
import Help, { generateMetadata as helpMeta } from './help/page'
import Topic, { generateMetadata as topicMeta } from './help/[slug]/page'
import Policy, { generateMetadata as policyMeta } from './policies/[slug]/page'

vi.mock('../server/catalog', () => ({ apiOrigin: () => 'https://fixture.invalid' }))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

const emptyQuery = { searchParams: Promise.resolve({}) }
const props = (slug: string) => ({ params: Promise.resolve({ slug }), ...emptyQuery })
const cases = [
  { key: 'about', path: '/about', type: 'AboutPage', index: true, page: About, meta: () => aboutMeta(emptyQuery) },
  { key: 'contact', path: '/contact', type: 'ContactPage', index: true, page: Contact, meta: () => contactMeta(emptyQuery) },
  { key: 'help', path: '/help', type: 'CollectionPage', index: true, page: Help, meta: () => helpMeta(emptyQuery) },
  { key: 'help-checkout', path: '/help/checkout', type: 'WebPage', index: true, page: () => Topic(props('checkout')), meta: () => topicMeta(props('checkout')) },
  { key: 'terms', path: '/policies/terms', type: 'WebPage', index: false, page: () => Policy(props('terms')), meta: () => policyMeta(props('terms')) },
] as const

it.each(cases)('uses the published $key SEO fields in document schema without changing canonical or breadcrumbs', async c => {
  const origin = 'https://example.test'
  vi.stubEnv('PUBLIC_WEB_ORIGIN', origin)
  vi.stubEnv('APP_ENVIRONMENT', 'production')
  vi.stubEnv('NODE_ENV', 'test')
  const render = async () => {
    const html = renderToStaticMarkup(<MemoryRouter>{await c.page()}</MemoryRouter>)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const nodes = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap(el => JSON.parse(el.textContent ?? 'null'))
    return {
      page: nodes.find(n => n['@type'] === c.type),
      breadcrumb: nodes.find(n => n['@type'] === 'BreadcrumbList'),
      organization: nodes.find(n => n['@type'] === 'Organization'),
    }
  }
  const seoFetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: {} }))
    .mockResolvedValueOnce(Response.json({ data: {} }))
    .mockResolvedValueOnce(Response.json({ data: { seoTitle: '  عنوان منتشرشده  ', seoDescription: '  توضیح منتشرشده  ', canonical: 'https://evil.invalid/', indexable: !c.index, type: 'Product' } }))
    .mockResolvedValueOnce(Response.json({ data: { seoTitle: 'عنوان منتشرشده', seoDescription: 'توضیح منتشرشده' } }))
    .mockRejectedValueOnce(new Error('unavailable'))
  const identity = { footerTagline: 'یراق آزمایشی', organizationDescription: 'معرفی آزمایشی فروشگاه' }
  const fetch = vi.fn((url: string) => url.endsWith('/storefront-footer') ? Promise.resolve(Response.json({ data: { ...defaultStorefrontFooter(), identity } }))
    : url.endsWith('/seo/help-editorial') ? Promise.resolve(Response.json({ data: {} })) : seoFetch())
  vi.stubGlobal('fetch', fetch)
  const original = await render()
  const originalMeta = await c.meta()
  if (c.key === 'about' || c.key === 'contact') expect(original.organization.description).toBe(identity.organizationDescription)
  expect(original.page.description).toBe(originalMeta.description)
  expect(original.page.url).toBe(origin + c.path)
  const changed = await render()
  const changedMeta = await c.meta()
  expect(changed.page).toMatchObject({
    '@type': c.type, '@id': origin + c.path + '#webpage', url: origin + c.path,
    name: 'عنوان منتشرشده', description: 'توضیح منتشرشده',
  })
  expect(changedMeta.title).toBe('عنوان منتشرشده | ایرانی یراق')
  expect(changedMeta.description).toBe(changed.page.description)
  expect(changedMeta.alternates?.canonical).toBe(changed.page.url)
  expect(changedMeta.robots).toMatchObject({ index: c.index })
  expect(changed.breadcrumb).toEqual(original.breadcrumb)
  expect(await render()).toEqual(original)
  expect(seoFetch).toHaveBeenCalledTimes(5)
  expect(fetch.mock.calls.filter(call => call[0].endsWith('/seo/help-editorial'))).toHaveLength(c.key === 'help' ? 3 : c.key === 'help-checkout' ? 5 : 0)
  for (const call of fetch.mock.calls.filter(call => !call[0].endsWith('/seo/help-editorial') && !call[0].endsWith('/storefront-footer'))) expect(call[0]).toBe('https://fixture.invalid/api/v1/catalog/seo/pages/' + c.key)
})
