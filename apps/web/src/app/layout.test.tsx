import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import RootLayout, { metadata } from './layout'

vi.mock('../server/blog', () => ({ hasLiveBlog: async () => false }))
vi.mock('../server/storefront-footer', () => ({ storefrontFooter: async () => ({ groups: [], quickLinks: [], directions: { enabled: false }, androidApps: [], iosInstall: { enabled: false } }) }))
vi.mock('../components/next/Storefront', () => ({
  Storefront: ({ children, consentNotice }: { children: ReactNode; consentNotice?: ReactNode }) => <>{consentNotice}{children}</>,
}))
vi.mock('next/navigation', () => ({ usePathname: () => '/' }))

afterEach(() => vi.unstubAllEnvs())

test('provides standalone home-screen metadata and the owner-approved Apple icon', () => {
  expect(metadata.manifest).toBe('/manifest.webmanifest')
  expect(metadata.appleWebApp).toMatchObject({ capable: true, statusBarStyle: 'default' })
  expect(metadata.other).toMatchObject({ 'apple-mobile-web-app-capable': 'yes' })
  expect(metadata.icons).toMatchObject({ apple: [{ url: '/pwa/icon-180.png', sizes: '180x180', type: 'image/png' }] })
})

async function renderPage(staging: boolean, approved: boolean, id = 'G-TEST1234') {
  vi.stubEnv('GA4_FUNNEL_ENABLED', 'true')
  vi.stubEnv('GA4_FUNNEL_STAGING_MODE', String(staging))
  vi.stubEnv('GA4_FUNNEL_PRIVACY_APPROVED', String(approved))
  vi.stubEnv('GA4_FUNNEL_MEASUREMENT_ID', id)
  const html = renderToStaticMarkup(await RootLayout({ children: <main>Store</main> }))
  const doc = new DOMParser().parseFromString(html, 'text/html')
  expect(doc.querySelector('main')?.textContent).toBe('Store')
  expect(doc.querySelector('script[src]')).toBeNull()
  return doc
}

test('server markup has an inert notice and no measurement data before privacy approval', async () => {
  const doc = await renderPage(false, false)
  expect(doc.querySelector('section[data-consent-preview][inert][aria-label="انتخاب آمار بازدید"]')).not.toBeNull()
  expect(doc.body.dataset.analyticsFunnel).toBeUndefined()
  expect(doc.body.dataset.analyticsMeasurementId).toBeUndefined()
  expect(doc.head.querySelector('script')?.textContent).toContain('iraniyaragh_analytics_consent')
})

test.each([
  [false, 'G-TEST1234'],
  [true, 'G-TEST1234"></script><script>invalid()'],
])('staging omits the tracker for an unapproved or invalid config (approved %s)', async (approved, id) => {
  const doc = await renderPage(true, approved, id)
  expect(doc.querySelector('script, [data-consent-preview], [data-analytics-funnel]')).toBeNull()
  expect(doc.documentElement.outerHTML).not.toContain(id)
})

test('approved staging keeps the notice inert until hydration without fetching tags', async () => {
  const doc = await renderPage(true, true)
  expect(doc.body.dataset.analyticsFunnel).toBe('enabled')
  expect(doc.body.dataset.analyticsMeasurementId).toBe('G-TEST1234')
  expect(doc.querySelector('[data-consent-preview][inert]')).not.toBeNull()
})
