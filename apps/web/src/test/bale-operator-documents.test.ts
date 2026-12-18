// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../app/bale/operator/route'
import { POST } from '../app/bale/operator/panel/route'

const origin = 'https://panel.example.org'
function launch(suffix = '') { return GET(new Request(origin + '/bale/operator' + suffix)) }
function handoff(body: string, from = origin, type = 'application/x-www-form-urlencoded') {
  return POST(new Request(origin + '/bale/operator/panel', {
    method: 'POST', headers: { origin: from, 'content-type': type }, body,
  }))
}

describe('operator document isolation', () => {
  beforeEach(() => { vi.stubEnv('PUBLIC_WEB_ORIGIN', origin) })
  afterEach(() => { vi.unstubAllEnvs() })

  it('only loads the official SDK as first script in a credential-free launch document', async () => {
    const response = launch()
    expect(response.headers.get('x-bale-operator-document')).toBe('launch')
    const html = await response.text()
    expect(html.match(/<script[^>]+>/g)).toEqual([
      '<script src="https://tapi.bale.ai/miniapp.js" referrerpolicy="no-referrer">',
      '<script defer src="/bale-operator/launch.js">',
    ])
    expect(html).not.toMatch(/_next|gtag|Analytics|data-ticket|authorization/i)
    expect(launch('?initData=forbidden').status).toBe(400)
  })

  it('only embeds an encoded ticket in a no-store first-party document', async () => {
    const raw = 'test&نام=<script>bad()</script>"'
    const response = await handoff(new URLSearchParams({ initData: raw }).toString())
    expect(response.status).toBe(200)
    expect(response.headers.get('x-bale-operator-document')).toBe('panel')
    expect(response.headers.get('x-robots-tag')).toContain('noindex')
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await response.text()
    expect(html).toContain(Buffer.from(raw).toString('base64url'))
    expect(html).not.toMatch(/_next|gtag|Analytics|tapi\.bale|bad\(\)|<iframe/i)
    expect(html.match(/<script[^>]+>/g)).toEqual(['<script type="module" src="/bale-operator/start.js">'])
  })

  it.each([
    ['initData=t', 'null', 'application/x-www-form-urlencoded', 403],
    ['initData=t', 'https://incorrect.example', 'application/x-www-form-urlencoded', 403],
    ['initData=t', origin, 'application/json', 400],
    ['', origin, 'application/x-www-form-urlencoded', 400],
    ['x=t', origin, 'application/x-www-form-urlencoded', 400],
    ['initData=t&initData=2', origin, 'application/x-www-form-urlencoded', 400],
    ['initData=t&role=admin', origin, 'application/x-www-form-urlencoded', 400],
    ['initData=' + 'x'.repeat(8193), origin, 'application/x-www-form-urlencoded', 400],
    ['initData=' + 'x'.repeat(25000), origin, 'application/x-www-form-urlencoded', 413],
  ])('rejects invalid handoff case %# without a frame marker', async (body, from, type, status) => {
    const response = await handoff(body, from, type)
    expect(response.status).toBe(status)
    expect(response.headers.has('x-bale-operator-document')).toBe(false)
  })
})
