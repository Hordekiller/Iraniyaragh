import { describe, expect, it } from 'vitest'
import { appPaymentReturnHref } from '../lib/android-payment-link'
import { androidPaymentReturnEnabled, appLinksAssociation, browserPaymentFallback } from './android-payment-return'

const prod = { NODE_ENV: 'production', APP_ENVIRONMENT: 'production', PUBLIC_WEB_ORIGIN: 'https://iraniyaragh.com', ANDROID_PAYMENT_RETURN_ENABLED: 'true' }

describe('website Android payment handoff', () => {
  it('never enables a generic staging host or automatically follows public URLs', () => {
    expect(androidPaymentReturnEnabled(prod)).toBe(true)
    expect(androidPaymentReturnEnabled({ ...prod, ANDROID_PAYMENT_RETURN_ENABLED: 'false' })).toBe(false)
    expect(androidPaymentReturnEnabled({ ...prod, APP_ENVIRONMENT: 'staging' })).toBe(false)
    for (const PUBLIC_WEB_ORIGIN of [
      undefined, 'https://www.iraniyaragh.com', 'http://iraniyaragh.com',
      'https://iraniyaragh.com:444', 'https://iraniyaragh.com:443', 'https://iraniyaragh.com/',
      'https://iraniyaragh.com/checkout', 'https://iraniyaragh.com?x=1',
      'https://example.com', 'https://iraniyaragh.com.example.com',
    ]) expect(androidPaymentReturnEnabled({ ...prod, PUBLIC_WEB_ORIGIN })).toBe(false)
  })

  it('publishes the two exact package and release-certificate associations, JSON and no redirects', async () => {
    const response = appLinksAssociation(prod)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('application/json')
    expect(response.headers.get('Location')).toBeNull()
    expect(await response.json()).toEqual([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app', package_name: 'com.agon.app',
        sha256_cert_fingerprints: ['32:0B:C0:60:6A:36:99:C5:66:BA:5E:70:3E:1F:17:E0:86:49:4B:C9:5D:23:59:07:B7:AB:03:CE:D0:63:8D:65'],
      },
    }, {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app', package_name: 'com.iraniyaragh.app',
        sha256_cert_fingerprints: ['3A:64:07:B7:A8:3A:49:AF:29:69:94:5B:39:91:A2:B9:87:7D:C8:86:63:05:1C:03:1C:FC:69:95:CD:83:41:DD'],
      },
    }])
    expect(appLinksAssociation({}).status).toBe(404)
  })

  it('uses a same-origin fallback and never asserts payment or exposes a referrer', async () => {
    const response = browserPaymentFallback(new Request('https://iraniyaragh.com/app/payment-return?order=fixture-id'), prod)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(response.headers.get('Location')).toBeNull()
    const html = await response.text()
    expect(html).toContain('href="/payment/fixture-id/result"')
    expect(html).toContain('href="/account/custom-doors/fixture-id"')
    expect(html.match(/<a href=/gu)).toHaveLength(3)
    expect(html).toContain('intent://iraniyaragh.com/app/payment-return?order=fixture-id#Intent;scheme=https;package=com.iraniyaragh.app;S.browser_fallback_url=https%3A%2F%2Firaniyaragh.com%2Fapp%2Fpayment-return%3Forder%3Dfixture-id;end')
    expect(html).not.toContain('package=com.agon.app')
    expect(html).not.toMatch(/<script|token=|پرداخت موفق/u)
  })

  it('rejects injection, duplicate, traversal and unrelated callback parameters', async () => {
    for (const q of ['', '?order=..%2fother', '?order=x&order=y', '?order=x&Status=OK', '?order=%3Cimg%3E']) {
      const body = await browserPaymentFallback(new Request('https://iraniyaragh.com/app/payment-return' + q), prod).text()
      expect(body).toContain('href="/payment-return"')
      expect(body).not.toContain('/account/custom-doors/')
      expect(body).not.toContain('intent://')
      expect(body).not.toMatch(/href="\/payment\//u)
    }
    expect(browserPaymentFallback(new Request('http://localhost/app/payment-return?order=test'), {}).status).toBe(404)
    expect(appPaymentReturnHref('safe_opaque-id')).toBe('/app/payment-return?order=safe_opaque-id')
    for (const invalid of ['', 'x'.repeat(129), '<script>', 'x/y', '../x', 'x?Status=OK']) expect(appPaymentReturnHref(invalid)).toBeNull()
  })
})
