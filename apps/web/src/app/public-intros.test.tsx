import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { PAGE_INTROS } from '@iranyaragh/contracts'
import About from './about/page'
import Contact from './contact/page'
import Help from './help/page'
import Topic, { generateMetadata as topicMetadata } from './help/[slug]/page'
import Policy, { generateMetadata } from './policies/[slug]/page'

vi.mock('server-only', () => ({}))
vi.mock('../server/catalog', () => ({ apiOrigin: () => 'https://fixture.invalid' }))
vi.mock('../server/policy', () => ({ metadataFor: (data: unknown) => data }))
vi.mock('../server/structured-data', () => ({
  JsonLd: () => null, organizationJsonLd: () => ({}), websiteJsonLd: () => ({}),
  breadcrumb: () => ({}), webpageJsonLd: () => ({}),
}))

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const props = (slug: string) => ({ params: Promise.resolve({ slug }) })
const pages = {
  terms: () => Policy(props('terms')), contact: Contact, about: About, help: Help,
  'help-checkout': () => Topic(props('checkout')), 'help-payment': () => Topic(props('payment')),
  'help-returns-support': () => Topic(props('returns-support')),
}

it.each(Object.keys(pages) as (keyof typeof pages)[])('renders the existing %s default or only its published intro on the server', async key => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'false')
  let reads = 0
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/storefront-footer')) return Response.json({ data: {} })
    if (url.endsWith('/seo/help-editorial')) return Response.json({ data: {} })
    return Response.json({ data: ++reads === 1 ? {} : { intro: 'راهنمای تازه', draft: 'خصوصی' } })
  })
  vi.stubGlobal('fetch', fetch)
  const html = async () => renderToStaticMarkup(<MemoryRouter>{await pages[key]()}</MemoryRouter>)
  const original = await html()
  expect(original).toContain(PAGE_INTROS[key])
  const changed = await html()
  expect(changed).toBe(original.replace(PAGE_INTROS[key], 'راهنمای تازه'))
  expect(fetch).toHaveBeenCalledTimes(key.startsWith('help') || key === 'about' || key === 'contact' ? 4 : 2)
  expect(fetch).toHaveBeenCalledWith('https://fixture.invalid/api/v1/catalog/seo/pages/' + key, expect.anything())
})

it('fails back to protected terms without touching indexing or metadata', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ data: { intro: '<script>unsafe()</script>' } }))
    .mockResolvedValueOnce(Response.json({ data: { intro: 'راهنمای تازه', seoTitle: 'عنوان' } }))
  vi.stubGlobal('fetch', fetch)
  for (let i = 0; i < 2; i++) {
    const html = renderToStaticMarkup(<MemoryRouter>{await pages.terms()}</MemoryRouter>)
    expect(html).toContain(PAGE_INTROS.terms)
    expect(html).toContain('حق انصراف خرید غیرحضوری')
    expect(html).not.toContain('unsafe')
  }
  expect(await generateMetadata(props('terms'))).toMatchObject({ title: 'عنوان', path: '/policies/terms', indexable: false })
})

it('keeps the privacy page outside the editable policy slot', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const html = renderToStaticMarkup(<MemoryRouter>{await Policy(props('privacy'))}</MemoryRouter>)
  expect(html).toContain('حریم خصوصی')
  expect(html).not.toContain(PAGE_INTROS.terms)
  expect(fetch).not.toHaveBeenCalled()
})

it('uses the published editorial summary on the topic and landing page, never a draft', async () => {
  const summary = 'راهنمای تازهٔ جستجوی کالا'
  const fetch = vi.fn(async (url: string) => Response.json({ data: url.endsWith('/seo/help-editorial')
    ? { 'help-find-products': summary, draft: 'خصوصی' } : {} }))
  vi.stubGlobal('fetch', fetch)
  for (const element of [await Help(), await Topic(props('find-products'))]) {
    const html = renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>)
    expect(html).toContain(summary)
    expect(html).not.toContain('خصوصی')
  }
})

it('rejects unknown guide slugs before fetching content or metadata', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const params = Promise.resolve({ slug: 'unknown-guide' })
  await expect(Topic({ params })).rejects.toThrow()
  await expect(topicMetadata({ params, searchParams: Promise.resolve({}) })).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
})
