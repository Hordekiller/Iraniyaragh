import { createHash } from 'node:crypto'
import { androidPaymentReturnEnabled } from './android-payment-return'

// Standalone document. Neither the web application nor an analytics script should
// see the gateway fragment. Only the merchant origin is sent to the payment host.
const style = `body{font:1rem/1.9 Tahoma,Arial,sans-serif;color:#13243d;background:#f1f5fa;margin:0}
main{max-width:28rem;margin:12vh auto;background:white;padding:1.5rem;border-radius:1rem;box-shadow:0 4px 25px #17274510}
h1{font-size:1.25rem}a:not([hidden]){display:block;background:#0754a3;color:white;text-align:center;text-decoration:none;border-radius:.75rem;padding:.7rem}p:last-of-type{font-size:.88rem;color:#495d75}`
const script = `(async () => {
  const fragment = location.hash
  let active = true
  history.replaceState(null, '', location.pathname)
  addEventListener('pagehide', () => {
    active = false
    const link = document.getElementById('pay')
    link.hidden = true
    link.removeAttribute('href')
    document.getElementById('status').textContent = 'برای بررسی نتیجه به برنامه برگردید.'
  })
  const match = /^#([A-Za-z0-9_-]{1,128})[.]([A-Za-z0-9-]{1,128})$/.exec(fragment)
  const status = document.getElementById('status')
  if (match && location.origin === 'https://iraniyaragh.com') {
    const [, orderId, authority] = match
    try {
      const response = await fetch('/api/v1/payments/zarinpal/android-continuation', {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, authority }), signal: AbortSignal.timeout?.(10000)
      })
      if (active && response.status === 204) {
        const link = document.getElementById('pay')
        link.href = 'https://payment.zarinpal.com/pg/StartPay/' + authority
        link.hidden = false
        status.textContent = 'برای ادامهٔ پرداخت همین سفارش، وارد درگاه زرین‌پال شوید.'
        return
      }
    } catch {}
  }
  status.textContent = 'امکان ادامهٔ پرداخت نیست. به برنامه برگردید و وضعیت همان سفارش را بررسی کنید.'
})()`

export function androidPaymentStart(request: Request, env: Readonly<Record<string, string | undefined>> = process.env): Response {
  const headers = {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'strict-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; style-src 'sha256-" + createHash('sha256').update(style).digest('base64') + "'; script-src 'sha256-" + createHash('sha256').update(script).digest('base64') + "'",
  }
  if (!androidPaymentReturnEnabled(env) || new URL(request.url).search)
    return new Response(null, { status: 404, headers })
  return new Response(`<!doctype html>
<html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ادامهٔ پرداخت | ایرانی یراق</title>
<style>${style}</style>
<main><h1>پرداخت سفارش ایرانی یراق</h1>
<p id="status" role="status">در حال بررسی امکان ادامهٔ پرداخت…</p>
<a hidden id="pay" referrerpolicy="strict-origin">ادامه در زرین‌پال</a>
<p>برای انصراف، این صفحه را ببندید و وضعیت سفارش را در برنامه بررسی کنید.</p>
<noscript>برای ادامهٔ پرداخت باید جاوااسکریپت مرورگر فعال باشد.</noscript></main>
<script>${script}</script></html>`, { headers })
}
