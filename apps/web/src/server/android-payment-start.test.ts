// @vitest-environment node
import { DomUtils, parseDocument } from 'htmlparser2'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { androidPaymentStart } from './android-payment-start'

const origin = 'https://iraniyaragh.com'
const url = origin + '/app/payment-start'
const env = { NODE_ENV: 'production', APP_ENVIRONMENT: 'production', PUBLIC_WEB_ORIGIN: origin, ANDROID_PAYMENT_RETURN_ENABLED: 'true' }
const fragment = '#QA_431.A-fixture'
const render = () => androidPaymentStart(new Request(url), env)
function inlineScript(html: string) {
  const scripts = DomUtils.getElementsByTagName('script', parseDocument(html).children, true)
  if (scripts.length !== 1 || 'src' in scripts[0].attribs) throw new Error('Expected one inline script')
  return DomUtils.textContent(scripts[0])
}

async function run(hash: string, code = 204, host = origin) {
  const html = await render().text()
  const source = inlineScript(html)
  if (!source) throw new Error('Missing payment handoff')
  const pay = { hidden: true, href: '', removeAttribute: vi.fn() }
  const status = { textContent: '' }
  const replaceState = vi.fn()
  const addEventListener = vi.fn()
  const fetch = vi.fn(async () => {
    expect(replaceState).toHaveBeenCalledWith(null, '', '/app/payment-start')
    if (code === 0) throw new Error('offline')
    return { status: code }
  })
  await runInNewContext(source, {
    location: { hash, origin: host, pathname: '/app/payment-start' }, history: { replaceState },
    document: { getElementById: (id: string) => id === 'pay' ? pay : status },
    addEventListener, fetch, AbortSignal,
  })
  return { pay, status, fetch, replaceState, addEventListener }
}

describe('standalone Android merchant document', () => {
  it('parses the actual document and rejects multiple or external scripts', () => {
    expect(inlineScript('<SCRIPT>example()</ScRiPt>')).toBe('example()')
    for (const html of ['', '<script></script><script></script>', '<SCRIPT src="/test"></SCRIPT>'])
      expect(() => inlineScript(html)).toThrow('Expected one inline script')
  })
  it('requires the exact storefront gate and never accepts query parameters', () => {
    expect(androidPaymentStart(new Request(url), {}).status).toBe(404)
    expect(androidPaymentStart(new Request(url), { ...env, PUBLIC_WEB_ORIGIN: origin + '.invalid' }).status).toBe(404)
    expect(androidPaymentStart(new Request(url + '?url=https://example.com'), env).status).toBe(404)
  })
  it('serves a locked down document without a redirect, hidden destination or third-party resources', async () => {
    const page = render()
    expect(page.status).toBe(200)
    expect(page.headers.get('cache-control')).toContain('no-store')
    expect(page.headers.get('referrer-policy')).toBe('strict-origin')
    expect(page.headers.get('location')).toBeNull()
    const html = await page.text()
    const script = inlineScript(html)
    const hash = createHash('sha256').update(script).digest('base64')
    expect(page.headers.get('content-security-policy')).toContain("script-src 'sha256-" + hash + "'")
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(html).toContain('<a hidden id="pay" referrerpolicy="strict-origin">')
    expect(html).not.toMatch(/ href=| src=|<form|پرداخت موفق/u)
  })
  it('only allows a user click to the fixed production host after a private, exact pair check', async () => {
    const result = await run(fragment)
    expect(result.fetch).toHaveBeenCalledTimes(1)
    expect(result.fetch).toHaveBeenCalledWith('/api/v1/payments/zarinpal/android-continuation', {
      method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, signal: expect.anything(),
      body: JSON.stringify({ orderId: 'QA_431', authority: 'A-fixture' }),
    })
    expect(result.pay.href).toBe('https://payment.zarinpal.com/pg/StartPay/A-fixture')
    expect(result.pay.hidden).toBe(false)
    expect(result.addEventListener.mock.calls[0][0]).toBe('pagehide')
    result.addEventListener.mock.calls[0][1]()
    expect(result.pay.removeAttribute).toHaveBeenCalledWith('href')
    expect(result.pay.hidden).toBe(true)
  })
  it('erases malformed fragments and never sends them to the server', async () => {
    for (const value of ['', '#', '#.x', '#a.', '#x.y.z', '#x.y&Status=OK', '#a.%2F', '#a.https://evil.test', '#a.b#c',
      '#a.' + 'x'.repeat(129), '#' + 'a'.repeat(129) + '.b']) {
      const result = await run(value)
      expect(result.replaceState).toHaveBeenCalledOnce()
      expect(result.fetch).not.toHaveBeenCalled()
      expect(result.pay.href).toBe('')
    }
    expect((await run(fragment, 204, 'https://other.test')).fetch).not.toHaveBeenCalled()
  })
  it('fails closed for redirects, HTML fallbacks, expired attempts and network failure', async () => {
    for (const code of [0, 200, 302, 401, 404, 409, 503]) {
      const result = await run(fragment, code)
      expect(result.pay.href).toBe('')
      expect(result.pay.hidden).toBe(true)
      expect(result.status.textContent).toContain('امکان ادامهٔ پرداخت نیست')
    }
  })
})
