import { safePaymentOrderId } from '../lib/android-payment-link'
import { publicOrigin } from './policy'

// Keep legacy installs working, without claiming the rejected package for the new signer.
const LEGACY_RELEASE_CERTIFICATE = '32:0B:C0:60:6A:36:99:C5:66:BA:5E:70:3E:1F:17:E0:86:49:4B:C9:5D:23:59:07:B7:AB:03:CE:D0:63:8D:65'
const MYKET_RELEASE_CERTIFICATE = '3A:64:07:B7:A8:3A:49:AF:29:69:94:5B:39:91:A2:B9:87:7D:C8:86:63:05:1C:03:1C:FC:69:95:CD:83:41:DD'
const MYKET_PACKAGE = 'com.iraniyaragh.app'
const NO_STORE = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }

export function androidPaymentReturnEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.ANDROID_PAYMENT_RETURN_ENABLED !== 'true') return false
  if (env.APP_ENVIRONMENT === 'test' && env.NODE_ENV !== 'production') return true
  if (env.APP_ENVIRONMENT !== 'production' || !env.PUBLIC_WEB_ORIGIN) return false
  // This is the configured storefront identity, not a URL to fetch.
  try {
    const origin = new URL(publicOrigin({ NODE_ENV: 'production', PUBLIC_WEB_ORIGIN: env.PUBLIC_WEB_ORIGIN }))
    return origin.protocol === 'https:' && origin.hostname === 'iraniyaragh.com' && origin.port === ''
  } catch {
    return false
  }
}

export function appLinksAssociation(env: Readonly<Record<string, string | undefined>> = process.env): Response {
  if (!androidPaymentReturnEnabled(env)) return new Response(null, { status: 404, headers: NO_STORE })
  return Response.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'com.agon.app', sha256_cert_fingerprints: [LEGACY_RELEASE_CERTIFICATE] },
  }, {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: MYKET_PACKAGE, sha256_cert_fingerprints: [MYKET_RELEASE_CERTIFICATE] },
  }], { headers: { ...NO_STORE, 'X-Content-Type-Options': 'nosniff' } })
}

export function browserPaymentFallback(request: Request, env: Readonly<Record<string, string | undefined>> = process.env): Response {
  if (!androidPaymentReturnEnabled(env)) return new Response(null, { status: 404, headers: NO_STORE })
  const query = new URL(request.url).searchParams
  const values = query.getAll('order')
  const id = values.length === 1 && Array.from(query.keys()).length === 1 ? safePaymentOrderId(values[0]) : null
  // Never infer the order type or read customer data from this public route.
  const retryUrl = id === null ? null : new URL('https://iraniyaragh.com/app/payment-return')
  if (retryUrl && id) retryUrl.searchParams.set('order', id)
  const appIntent = retryUrl === null ? null : 'intent://' + retryUrl.host + retryUrl.pathname + retryUrl.search + '#Intent;scheme=https;package=' + MYKET_PACKAGE
    + ';S.browser_fallback_url=' + encodeURIComponent(retryUrl.href) + ';end'
  const fallback = id === null
    ? '<p><a href="/payment-return">بررسی وضعیت در سایت</a></p>'
    : '<p><a href="' + appIntent + '" rel="noreferrer">باز کردن برنامه ایرانی یراق</a></p>'
      + '<p><a href="/payment/' + encodeURIComponent(id) + '/result">بررسی سفارش فروشگاه</a></p>'
      + '<p><a href="/account/custom-doors/' + encodeURIComponent(id) + '">بررسی سفارش درب اختصاصی</a></p>'
  const html = '<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>بازگشت از پرداخت | ایرانی یراق</title><main><h1>بازگشت از پرداخت</h1><p>این لینک نتیجهٔ پرداخت نیست. اگر برنامه باز نشد، وضعیت را در سایت یا از بخش سفارش‌های حساب در برنامه بررسی کنید.</p>' + fallback + '</main></html>'
  return new Response(html, { headers: {
    ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  } })
}
