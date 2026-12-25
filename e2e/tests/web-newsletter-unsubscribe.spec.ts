import { expect, test } from '@playwright/test'

const TOKEN = 'A'.repeat(43)
const ENDPOINT = '/api/v1/notifications/newsletter/unsubscribe'

test('newsletter withdrawal is anonymous, private, explicit, and RTL at the current viewport', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(new URL(origin).hostname)
  let posts = 0
  const unexpected: string[] = []
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) {
      unexpected.push(url.origin)
      await route.abort()
    } else if (url.pathname === ENDPOINT) {
      expect(request.method()).toBe('POST')
      expect(request.postDataJSON()).toEqual({ token: TOKEN })
      expect(request.headers()).not.toHaveProperty('authorization')
      posts++
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"processed":true}}' })
    } else await route.continue()
  })
  const response = await page.goto(origin + '/newsletter/unsubscribe#' + TOKEN)
  expect(response?.ok()).toBe(true)
  expect(response?.headers()['x-robots-tag']).toContain('noindex')
  expect(response?.headers()['cache-control']).toContain('no-store')
  expect(response?.headers()['referrer-policy']).toBe('no-referrer')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page).toHaveURL(origin + '/newsletter/unsubscribe')
  const confirm = page.getByRole('button', { name: 'تأیید لغو عضویت' })
  await expect(confirm).toBeVisible()
  expect(posts).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBeTruthy()
  await expect(page.locator('#iraniyaragh-ga4')).toHaveCount(0)
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('اگر لینک معتبر و مربوط به عضویت فعلی بوده')
  await expect(confirm).toBeHidden()
  expect(posts).toBe(1)
  expect(unexpected).toEqual([])
})
