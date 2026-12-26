import { expect, test } from '@playwright/test'

// Start the dedicated analytics suite without the storefront-wide rejected fixture.
test.use({ serviceWorkers: 'block', storageState: { cookies: [], origins: [] } })

// Even a regression that loads an unexpected tag must not send real traffic.
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname)
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue()
    : route.abort())
})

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

// This stand-in serializes actual dataLayer page_view commands as GET and POST.
// It does not sanitize inputs or model Google's tag processing or attribution.
const interceptedTagTransport = `
(() => {
  const layer = window.dataLayer
  const endpoint = 'https://www.google-analytics.com/g/collect'
  const pending = []
  let first = true
  function consume(command) {
    if (command[0] !== 'event' || command[1] !== 'page_view') return
    const payload = command[2]
    const row = new URLSearchParams({ en: command[1], dl: payload.page_location, dr: payload.page_referrer })
    if (first) {
      first = false
      void fetch(endpoint + '?' + row).catch(() => {})
      return
    }
    pending.push(row.toString())
    if (pending.length === 2) {
      void fetch(endpoint + '?v=2', {
        method: 'POST', body: pending.splice(0, 2).join(String.fromCharCode(10)),
      }).catch(() => {})
    }
  }
  const originalPush = layer.push
  layer.push = function (...commands) {
    commands.forEach(consume)
    return originalPush.apply(this, commands)
  }
  layer.forEach(consume)
})()
`

test('consented GA4 attribution sends only sanitized public page views in the local transport fixture', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  const collectorOrigin = 'https://www.google-analytics.com'
  const hits: { method: string; location: string | null; referrer: string | null }[] = []
  let tagLoads = 0
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === 'https://www.googletagmanager.com' && url.pathname === '/gtag/js') {
      tagLoads++
      await route.fulfill({ contentType: 'application/javascript', body: interceptedTagTransport })
      return
    }
    if (url.origin === collectorOrigin && url.pathname === '/g/collect') {
      const body = request.postData()
      const rows = body?.trimEnd().split(/\r?\n/u) ?? ['']
      for (const row of rows) {
        const fields = new URLSearchParams(url.search)
        for (const [key, value] of new URLSearchParams(row)) fields.set(key, value)
        if (fields.get('en') === 'page_view') {
          hits.push({ method: request.method(), location: fields.get('dl'), referrer: fields.get('dr') })
        }
      }
      await route.abort()
      return
    }
    await route.fallback()
  })

  await page.goto('/?entry-secret=1#entry-fragment', { referer: 'https://www.google.com/search?q=private-term' })
  const choice = page.getByRole('dialog', { name: 'انتخاب آمار بازدید' })
  await expect(choice).toBeVisible()
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  expect(hits).toEqual([])
  expect(tagLoads).toBe(0)
  await choice.getByRole('button', { name: 'می‌پذیرم' }).click()

  const landing = { method: 'GET', location: origin + '/', referrer: 'https://www.google.com/' }
  await expect.poll(() => hits.slice()).toEqual([landing])
  // Next's History API integration updates usePathname without a document reload.
  const navigate = async (path: string) => {
    await page.evaluate(value => window.history.pushState(null, '', value), path)
    await expect(page).toHaveURL(origin + path)
  }
  const commands = () => page.evaluate(() => {
    const layer = (window as Window & { dataLayer?: ArrayLike<unknown>[] }).dataLayer ?? []
    return layer.filter(e => e[0] === 'event' && e[1] === 'page_view').map(e => e[2])
  })
  await navigate('/shop?route-secret=1#route-fragment')
  await expect.poll(async () => (await commands()).length).toBe(2)
  await navigate('/categories?another-secret=1#another-fragment')
  const expected = [
    landing,
    { method: 'POST', location: origin + '/shop', referrer: '' },
    { method: 'POST', location: origin + '/categories', referrer: '' },
  ]
  await expect.poll(() => hits.slice()).toEqual(expected)
  expect(tagLoads).toBe(1)
  // A same-path URL change must not track an additional distinct view.
  await navigate('/categories?different-secret=2#different-fragment')
  await navigate('/account?private-route-marker=1')
  await expect.poll(() => page.locator('#iraniyaragh-ga4').evaluate(script => {
    const id = new URL((script as HTMLScriptElement).src).searchParams.get('id')
    return (window as unknown as Record<string, unknown>)[`ga-disable-${id}`]
  })).toBe(true)
  const sent = await commands()
  expect(sent).toEqual(expected.map(hit => ({
    page_location: hit.location,
    page_path: new URL(hit.location!).pathname,
    page_referrer: hit.referrer,
    page_title: expect.any(String),
  })))
  expect(JSON.stringify(sent)).not.toMatch(/entry-secret|entry-fragment|private-term|route-secret|route-fragment|another-secret|another-fragment|different-secret|different-fragment|private-route-marker/u)
  await page.goto('/checkout?checkout-secret=1')
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  expect(hits).toEqual(expected)
  expect(tagLoads).toBe(1)

  // Revoke from the real privacy UI, not by altering the storage directly.
  await page.goto('/policies/privacy')
  const withPrivacyPage = [...expected, { method: 'GET', location: origin + '/policies/privacy', referrer: '' }]
  await expect.poll(() => hits.slice()).toEqual(withPrivacyPage)
  await page.getByRole('button', { name: 'تنظیم آمار بازدید' }).click()
  await expect(choice).toBeVisible()
  await choice.getByRole('button', { name: 'رد می‌کنم' }).click()
  await expect(choice).toHaveCount(0)
  await navigate('/shop?revoked-marker=1')
  expect(await commands()).toHaveLength(1)
  await page.reload()
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  await expect(choice).toHaveCount(0)
  expect(hits).toEqual(withPrivacyPage)
  expect(tagLoads).toBe(2)
})

test('first paint shows only an inert preview and respects a saved rejection before hydration', async ({ page }) => {
  // Leave the inline first-paint script active while withholding the React bundles.
  await page.route('**/*', route => route.request().resourceType() === 'script'
    ? route.abort()
    : route.fallback())
  await page.goto('/catalog')
  const preview = page.locator('[data-consent-preview][inert]')
  await expect(preview).toBeVisible()
  const interactive = await preview.locator('button').evaluateAll(buttons => buttons.map(button => {
    const rect = button.getBoundingClientRect()
    const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    button.focus()
    return document.activeElement === button || button.contains(target)
  }))
  expect(interactive).toEqual([false, false])
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  await page.evaluate(() => localStorage.setItem('iraniyaragh_analytics_consent', 'rejected'))
  await page.reload()
  await expect(preview).toHaveCount(1)
  await expect(preview).toBeHidden()
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
})

test('consent stays in flow above the purchase controls and search keeps one main landmark', async ({ page }) => {
  await page.goto('/products/ronix-2210-hammer-drill')
  const choice = page.getByRole('dialog', { name: 'انتخاب آمار بازدید' })
  const dock = page.locator('#product-purchase')
  await expect(choice).toBeVisible()
  await expect(dock).toBeVisible()
  for (const width of [320, 360, 390, 414, 768]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => page.evaluate(() => {
      const panel = document.querySelector('[role="dialog"][aria-label="انتخاب آمار بازدید"]')!
      const controls = document.getElementById('product-purchase')!
      return panel.getBoundingClientRect().bottom <= controls.getBoundingClientRect().top &&
        document.documentElement.scrollWidth <= window.innerWidth
    })).toBe(true)
  }
  await choice.locator('summary').press('Enter')
  await expect(choice.locator('details')).toHaveAttribute('open', '')
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  await choice.getByRole('button', { name: 'رد می‌کنم' }).click()
  await page.goto('/search')
  await expect(page.locator('#search-title')).toBeVisible()
  await expect(page.getByRole('main')).toHaveCount(1)
})
