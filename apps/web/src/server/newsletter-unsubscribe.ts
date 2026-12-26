import { createHash } from 'node:crypto'

// Standalone document: neither the storefront shell nor analytics should ever
// receive the unsubscribe token. A GET only presents an explicit confirmation.
const style = `*{box-sizing:border-box}body{font:1rem/1.9 Tahoma,Arial,sans-serif;color:#101827;background:#f1f5fa;margin:0}
main{width:min(calc(100% - 2rem),30rem);margin:8vh auto;background:white;padding:1.5rem;border-radius:1rem;box-shadow:0 4px 25px #17274510;overflow-wrap:anywhere}
h1{font-size:1.25rem;line-height:1.7}button:not([hidden]){display:block;width:100%;min-height:44px;background:#0054b8;color:white;font:inherit;font-weight:bold;border:0;border-radius:.75rem;padding:.65rem;cursor:pointer}
button:disabled{opacity:.65;cursor:wait}button:focus-visible,a:focus-visible{outline:3px solid #0054b8;outline-offset:3px}a{color:#004990;font-weight:bold;display:inline-flex;align-items:center;min-height:44px}[hidden]{display:none!important}`

const script = `(() => {
  let token = null
  let active = true
  let pending = false
  const status = document.getElementById('status')
  const confirm = document.getElementById('confirm')
  let fragment = location.hash
  try { history.replaceState(null, '', location.pathname) } catch {
    status.textContent = 'لینک لغو عضویت آماده نشد. تنظیمات حساب را بررسی کنید.'
    return
  }
  if (/^#[A-Za-z0-9_-]{43}$/.test(fragment)) token = fragment.slice(1)
  fragment = ''
  if (token === null) {
    status.textContent = 'برای لغو عضویت، لینک معتبر پیامک یا تنظیمات حساب را باز کنید.'
    return
  }
  confirm.hidden = false
  status.textContent = 'برای توقف پیام‌های خبرنامه، لغو عضویت را تأیید کنید. پیام‌های ضروری سفارش تحت تأثیر قرار نمی‌گیرند.'
  addEventListener('pagehide', () => {
    active = false
    token = null
    confirm.hidden = true
    status.textContent = 'برای بررسی دوباره، لینک اصلی را باز کنید.'
  })
  confirm.addEventListener('click', async () => {
    if (!active || pending || token === null) return
    pending = true
    confirm.disabled = true
    status.textContent = 'در حال ثبت درخواست…'
    try {
      const response = await fetch('/api/v1/notifications/newsletter/unsubscribe', {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }), signal: AbortSignal.timeout?.(10000),
      })
      const result = response.ok ? await response.json() : null
      if (!active) return
      if (result?.data?.processed === true) {
        token = null
        confirm.hidden = true
        status.textContent = 'درخواست بررسی شد؛ اگر لینک معتبر و مربوط به عضویت فعلی بوده، عضویت لغو شد.'
        return
      }
      throw new Error('Unconfirmed')
    } catch {
      if (active) status.textContent = 'نتیجهٔ درخواست تأیید نشد. دوباره تلاش کنید یا وضعیت را در حساب کاربری بررسی کنید.'
    } finally {
      pending = false
      if (active) confirm.disabled = false
    }
  })
})()`

export function newsletterUnsubscribeDocument(): Response {
  return new Response(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>لغو عضویت خبرنامه | ایرانی یراق</title><style>${style}</style>
<main><h1>لغو عضویت خبرنامه ایرانی یراق</h1>
<p id="status" role="status">در حال بررسی لینک لغو عضویت…</p>
<button hidden type="button" id="confirm">تأیید لغو عضویت</button>
<p><a href="/account/notifications" rel="noreferrer">مدیریت عضویت از حساب کاربری</a></p>
<noscript>برای بررسی لینک لغو عضویت، جاوااسکریپت مرورگر را فعال کنید.</noscript>
</main><script>${script}</script></html>`, { headers: {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; style-src 'sha256-" + createHash('sha256').update(style).digest('base64') + "'; script-src 'sha256-" + createHash('sha256').update(script).digest('base64') + "'",
  } })
}
