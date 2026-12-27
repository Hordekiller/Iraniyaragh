import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { isMobile, signInDiAsAdmin } from './helpers'

const api = process.env.API_E2E_URL ?? 'http://127.0.0.1:4000'
const realWeb = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174'
type BannerInput = {
  id: string; title: string; subtitle: string | null; ctaLabel: string; href: string;
  desktopMediaId: string; mobileMediaId: string | null; imageAlt: string;
  enabled: boolean; publishAt: string | null; unpublishAt: string | null;
}
type HeroConfig = { version: number; banners: Array<BannerInput & { desktopImage: unknown; mobileImage: unknown }> }

function inputs(config: HeroConfig): BannerInput[] {
  return config.banners.map(b => ({ id: b.id, title: b.title, subtitle: b.subtitle, ctaLabel: b.ctaLabel, href: b.href, desktopMediaId: b.desktopMediaId, mobileMediaId: b.mobileMediaId, imageAlt: b.imageAlt, enabled: b.enabled, publishAt: b.publishAt, unpublishAt: b.unpublishAt }))
}

test('published homepage hero is present in raw server HTML and reused during hydration', async ({ page, request }, info) => {
  test.skip(isMobile(page), 'The isolated admin mutation and SSR response are verified once on the desktop project.')
  // Never mutate real storefront data even if an e2e environment URL is misconfigured.
  for (const origin of [api, realWeb, String(info.project.use.baseURL)]) {
    expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname)
  }
  await signInDiAsAdmin(page)
  const adminRead = page.waitForRequest(req => req.method() === 'GET' && req.url().endsWith('/api/v1/catalog/homepage-hero/admin'))
  await page.goto('/settings/hero')
  const authorization = (await adminRead).headers().authorization
  expect(authorization).toMatch(/^Bearer /)
  if (!authorization) throw new Error('Missing staff access token in the isolated test fixture')

  const adminEndpoint = api + '/api/v1/catalog/homepage-hero/admin'
  const saved = await request.get(adminEndpoint, { headers: { authorization } })
  expect(saved.ok()).toBe(true)
  const original: HeroConfig = (await saved.json()).data.config
  const originalInputs = inputs(original)
  expect(originalInputs.length).toBeGreaterThan(1)

  const title = 'عنوان آزمایشی انتخاب یراق ' + randomUUID().slice(0, 8)
  const subtitle = 'متن آزمایشی منتشرشده از پنل مدیریت'
  const updated = await request.put(adminEndpoint, {
    headers: { authorization, 'Idempotency-Key': randomUUID() },
    data: { expectedVersion: original.version, banners: [{ ...originalInputs[0]!, title, subtitle, enabled: true, publishAt: null, unpublishAt: null }, ...originalInputs.slice(1)] },
  })
  expect(updated.ok()).toBe(true)
  const changed: HeroConfig = (await updated.json()).data.config

  try {
    const publicResponse = await request.get(api + '/api/v1/catalog/homepage-hero')
    expect(publicResponse.ok()).toBe(true)
    expect((await publicResponse.json()).data.banners[0]).toMatchObject({ title, subtitle })

    const start = performance.now()
    const initial = await request.get(realWeb + '/', { headers: { 'Cache-Control': 'no-cache' } })
    const rawMs = Math.round(performance.now() - start)
    expect(initial.ok()).toBe(true)
    const html = await initial.text()
    const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)]
    expect(headings).toHaveLength(1)
    expect(headings[0]?.[1]).toContain(title)
    expect(html).toContain(subtitle)

    const duplicateRequests: string[] = []
    const hydrationErrors: string[] = []
    page.on('request', req => { if (new URL(req.url()).pathname === '/api/v1/catalog/homepage-hero') duplicateRequests.push(req.url()) })
    page.on('pageerror', error => { if (/hydration|react error #418|react error #423/i.test(error.message)) hydrationErrors.push(error.message) })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(realWeb + '/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    // Exercise the hydrated slider, not just the SSR markup.
    await page.getByRole('button', { name: 'اسلاید بعدی' }).click()
    await expect(page.getByRole('heading', { level: 1, name: title })).toHaveCount(0)
    await page.getByRole('button', { name: 'اسلاید قبلی' }).click()
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    expect(duplicateRequests).toEqual([])
    expect(hydrationErrors).toEqual([])
    await info.attach('homepage-hero-ssr', { contentType: 'application/json', body: JSON.stringify({ rawResponseMs: rawMs, duplicateClientHeroRequests: duplicateRequests.length, hydrationErrors: hydrationErrors.length }) })
  } finally {
    const restored = await request.put(adminEndpoint, {
      headers: { authorization, 'Idempotency-Key': randomUUID() },
      data: { expectedVersion: changed.version, banners: originalInputs },
    })
    expect(restored.ok()).toBe(true)
    expect(inputs((await restored.json()).data.config)).toEqual(originalInputs)
  }
})
