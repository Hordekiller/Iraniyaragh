import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? '@playwright/test')

const origin = 'http://127.0.0.1:4141'
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1, hasTouch: true })
  const writes = []
  const external = []
  let allowRead = false
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) {
      external.push(url.origin)
      return route.abort()
    }
    if (url.pathname === '/api/v1/catalog/storefront-contacts') {
      return route.fulfill({ json: { data: { links: [] } } })
    }
    if (url.pathname === '/api/v1/custom-doors/visibility') {
      return route.fulfill({ json: { data: { enabled: true } } })
    }
    if (url.pathname !== '/api/v1/customers/me/support-chat') return route.continue()
    const token = req.headers().authorization
    if (!token?.startsWith('Bearer ')) return route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } })
    if (req.method() === 'GET') return route.fulfill({ json: { data: { messages: allowRead ? writes : [] } } })
    const body = req.postDataJSON()
    const row = { id: 'm-' + writes.length, content: body.content, sender: 'CUSTOMER' }
    writes.push({ ...row, request: body })
    allowRead = true
    return route.fulfill({ status: 201, json: { data: { message: row } } })
  })
  const hydrated = page.waitForResponse(response => response.url().endsWith('/api/v1/catalog/storefront-contacts'));
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await hydrated;
  await page.getByRole('button', { name: 'رد می‌کنم' }).click()
  const launcher = page.getByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
  await launcher.waitFor({ timeout: 30000 })
  assert.equal(await launcher.count(), 1)
  await launcher.click()
  await page.waitForFunction(() => !!document.querySelector('.support-hub'))
  await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click()
  await page.getByRole('button', { name: 'ورود به حساب', exact: true }).click()
  await page.locator('#login-mobile').fill('09123456789')
  await page.getByRole('button', { name: 'دریافت کد تایید', exact: true }).click()
  await page.locator('#login-otp-code').fill('123456')
  await page.getByRole('dialog').getByRole('button', { name: 'ورود به حساب', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  if ((await launcher.getAttribute('aria-expanded')) === 'false') { await launcher.click(); await page.getByRole('button', { name: 'شروع گفت‌وگو' }).click() }
  assert.equal(await page.getByRole('checkbox', { name: /پیام‌رسان بله/ }).count(), 0)
  const input = page.getByRole('textbox', { name: 'پیام پشتیبانی' })
  await input.fill('برای انتخاب لولا راهنمایی می‌خواهم.')
  await page.getByRole('button', { name: 'ثبت پیام' }).click()
  await page.getByText('پیام در وب‌سایت ثبت شد.').waitFor()
  assert.equal(writes.length, 1)
  assert.deepEqual(Object.keys(writes[0].request).sort(), ['clientKey', 'content'])
  assert.deepEqual(external, [])
  console.log('Mobile synthetic fixture auth, unique launcher, verified request envelope, no checkbox and website-only sends passed.')
} finally {
  await browser.close()
}
