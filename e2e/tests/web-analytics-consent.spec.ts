import { expect, test } from '@playwright/test'
import type { Request } from '@playwright/test'
import { isMobile, tap } from './helpers'

function isAnalyticsCollector(url: URL) {
  return (
    (url.hostname === 'google-analytics.com' || url.hostname.endsWith('.google-analytics.com')) &&
    /^\/(?:g\/)?collect$/.test(url.pathname)
  )
}

function pageViewsIn(request: Request) {
  if (request.method() !== 'GET' && request.method() !== 'POST') return []
  // Google can send a single query event or put event parameters on each POST line.
  const query = new URL(request.url()).searchParams
  return (request.postData() ?? '').split('\n').flatMap((row) => {
    const params = new URLSearchParams(query)
    new URLSearchParams(row).forEach((value, key) => params.set(key, value))
    return params.get('en') === 'page_view'
      ? [{ location: params.get('dl'), referrer: params.get('dr') ?? '' }]
      : []
  })
}

test('public analytics stays off until the visitor chooses, then rejection persists', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('iraniyaragh_analytics_consent'))
  await page.reload()

  const choice = page.getByRole('dialog', { name: 'انتخاب آمار بازدید' })
  await expect(choice).toBeVisible()
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)

  await choice.getByRole('button', { name: 'رد می‌کنم' }).click()
  await expect(choice).toHaveCount(0)
  await page.reload()
  await expect(choice).toHaveCount(0)
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
})

test.describe('consented Google tag', () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block' })

  test('reports the public landing and shop with a sanitized first referrer', async ({ baseURL, context, page }) => {
    test.skip(process.env.E2E_REAL_GOOGLE_TAG !== '1', 'Opt in to loading the public Google tag. Collector traffic stays intercepted.')
    if (!baseURL) throw new Error('A storefront base URL is required')
    const origin = new URL(baseURL).origin
    const views: ReturnType<typeof pageViewsIn> = []

    await context.route((url) => url.origin !== origin, async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === 'https://www.googletagmanager.com' && url.pathname === '/gtag/js' && request.resourceType() === 'script') {
        return route.continue()
      }
      if (isAnalyticsCollector(url)) {
        views.push(...pageViewsIn(request))
        return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } })
      }
      return route.abort()
    })

    const referrer = 'http://example.test/search?q=fixture'
    await page.goto('/?qa=fixture#landing', { referer: referrer })
    expect(await page.evaluate(() => document.referrer)).toBe(referrer)
    const choice = page.getByRole('dialog', { name: 'انتخاب آمار بازدید' })
    await expect(choice).toBeVisible()
    await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
    expect(views).toEqual([])

    await choice.getByRole('button', { name: 'می‌پذیرم' }).click()
    const firstView = { location: `${origin}/`, referrer: 'http://example.test/' }
    await expect.poll(() => views, { timeout: 15_000 }).toEqual([firstView])

    const landingDocument = await page.evaluate(() => performance.timeOrigin)
    const shop = isMobile(page)
      ? page.getByRole('navigation', { name: 'ناوبری پایین' }).getByRole('button', { name: 'فروشگاه', exact: true })
      : page.getByRole('banner').getByRole('link', { name: 'فروشگاه', exact: true })
    await tap(shop)
    await expect(page).toHaveURL(`${origin}/shop`)
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(landingDocument)
    const publicViews = [firstView, { location: `${origin}/shop`, referrer: '' }]
    await expect.poll(() => views, { timeout: 15_000 }).toEqual(publicViews)

    await page.goto('/checkout?qa=fixture#private')
    await expect(page).toHaveURL(`${origin}/checkout?qa=fixture#private`)
    await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
    // Leave a full batching window after checkout loads. Earlier requests are in views.
    await expect(page.waitForRequest(
      (request) => isAnalyticsCollector(new URL(request.url())) && pageViewsIn(request).length > 0,
      { timeout: 8_000 },
    )).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(views).toEqual(publicViews)
  })
})
