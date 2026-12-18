// A document, not a page: no storefront layout, tracker, router or customer data.
export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  if (new URL(request.url).search) return new Response(null, { status: 400 })
  return new Response(`<!doctype html>
<html lang="fa" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex,nofollow,noarchive"><title>ورود به پنل اپراتور | ایرانی یراق</title>
<link rel="stylesheet" href="/bale-operator/panel.css">
<script src="https://tapi.bale.ai/miniapp.js" referrerpolicy="no-referrer"></script>
<script defer src="/bale-operator/launch.js"></script>
</head><body><main class="screen" aria-live="polite">
<img src="/brand/favicon-192.png" width="64" height="64" alt="ایرانی یراق">
<h1>پنل اپراتور</h1><p id="status">در حال بررسی ورود از بله…</p>
<noscript>اجرای جاوااسکریپت برای ورود به پنل لازم است.</noscript>
</main></body></html>`, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'X-Bale-Operator-Document': 'launch',
  } })
}
