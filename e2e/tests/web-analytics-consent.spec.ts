import { expect, test } from '@playwright/test'

// Start the dedicated analytics suite without the storefront-wide rejected fixture.
test.use({ storageState: { cookies: [], origins: [] } })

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

test('accepted public landing sends only a sanitized first referrer; checkout stays private', async ({ page }) => {
  let attemptedRemoteCollection = 0
  await page.route('https://**/*', async route => {
    const url = new URL(route.request().url())
    if (url.hostname === 'www.googletagmanager.com' && url.pathname === '/gtag/js') {
      await route.fulfill({ contentType: 'application/javascript', body: '/* local intercepted tag: no outbound requests */' })
    } else if (url.hostname === 'google-analytics.com' || url.hostname.endsWith('.google-analytics.com')) {
      attemptedRemoteCollection++
      await route.abort()
    } else await route.fallback()
  })
  await page.goto('/?entry-secret=1', { referer: 'https://www.google.com/search?q=private-term' })
  await page.getByRole('button', { name: 'می‌پذیرم' }).click()
  const views = () => page.evaluate(() => {
    const layer = (window as Window & { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? []
    return layer.filter(e => e[0] === 'event' && e[1] === 'page_view').map(e => e[2])
  })
  await expect.poll(views).toEqual([
    expect.objectContaining({ page_path: '/', page_referrer: 'https://www.google.com/' }),
  ])
  expect(JSON.stringify(await views())).not.toMatch(/private-term|entry-secret/u)
  await page.goto('/checkout?checkout-secret=1')
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  expect(await views()).toEqual([])
  expect(attemptedRemoteCollection).toBe(0)
})
