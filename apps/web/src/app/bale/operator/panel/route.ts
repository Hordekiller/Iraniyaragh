import { publicOrigin } from '../../../../server/policy'

export const dynamic = 'force-dynamic'
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
}
const limit = 8192
const encodedLimit = 3 * limit + 'initData='.length
const reject = (status: number) => new Response('از دکمهٔ پنل اپراتور در بله وارد شوید.', { status, headers })

// Accept only the bounded same-origin form. This handoff is not authentication:
// the API alone verifies the raw signed data and decides operator eligibility.
export async function POST(request: Request) {
  if (request.headers.get('origin') !== publicOrigin()) return reject(403)
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (new URL(request.url).search || !request.body || type !== 'application/x-www-form-urlencoded') return reject(400)
  if (Number(request.headers.get('content-length')) > encodedLimit) return reject(413)
  const reader = request.body.getReader()
  const raw = Buffer.alloc(encodedLimit)
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.length > encodedLimit) {
        await reader.cancel()
        return reject(413)
      }
      raw.set(value, length)
      length += value.length
    }
  } catch { return reject(400) }
  const fields = new URLSearchParams(raw.toString('utf8', 0, length))
  const value = fields.get('initData')
  if (fields.size !== 1 || !value || Buffer.byteLength(value) > limit) return reject(400)
  // Safe alphabet in a one-use marker. No credentials in URLs, RSC or page props.
  const ticket = Buffer.from(value).toString('base64url')
  return new Response(`<!doctype html>
<html lang="fa" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="robots" content="noindex,nofollow,noarchive"><meta name="format-detection" content="telephone=no,address=no,email=no">
<title>پنل اپراتور | ایرانی یراق</title>
<link rel="stylesheet" href="/bale-operator/panel.css"><script type="module" src="/bale-operator/start.js"></script>
</head><body><div id="operator" data-ticket="${ticket}">
<main class="screen"><h1>پنل اپراتور</h1><p role="status">در حال بررسی دسترسی…</p>
<noscript>اجرای جاوااسکریپت برای ورود به پنل لازم است.</noscript></main>
</div></body></html>`, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'X-Bale-Operator-Document': 'panel' } })
}
