// @vitest-environment node
import { DomUtils, parseDocument } from 'htmlparser2'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { GET } from '../app/newsletter/unsubscribe/route'

const TOKEN = 'A'.repeat(43)
const ENDPOINT = '/api/v1/notifications/newsletter/unsubscribe'
const ROUTE = '/newsletter/unsubscribe'

function scriptFrom(html: string) {
  const scripts = DomUtils.getElementsByTagName('script', parseDocument(html).children, true)
  if (scripts.length !== 1 || 'src' in scripts[0].attribs) throw new Error('Expected exactly one standalone script')
  return DomUtils.textContent(scripts[0])
}

async function scenario(hash: string, result: unknown = { data: { processed: true } }) {
  const source = scriptFrom(await GET().text())
  const status = { textContent: '' }
  const confirm = { hidden: true, disabled: false, addEventListener: vi.fn() }
  const replaceState = vi.fn()
  const addEventListener = vi.fn()
  const fetch = vi.fn(async () => ({ ok: true, json: async () => result }))
  runInNewContext(source, {
    document: { getElementById: (id: string) => id === 'confirm' ? confirm : status },
    location: { hash, pathname: ROUTE },
    history: { replaceState },
    addEventListener, fetch, AbortSignal,
  })
  const click = () => confirm.addEventListener.mock.calls[0]?.[1]()
  return { confirm, status, replaceState, addEventListener, fetch, click }
}

describe('standalone newsletter unsubscribe route', () => {
  it('GET presents an RTL, private, no-cache document without app shell or analytics', async () => {
    const response = GET()
    const html = await response.text()
    const source = scriptFrom(html)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('content-security-policy')).toContain("script-src 'sha256-" + createHash('sha256').update(source).digest('base64') + "'")
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(html).toContain('<html lang="fa" dir="rtl">')
    expect(html).not.toMatch(/src=|gtag|google-analytics|googletagmanager|sessionStorage|localStorage/)
    expect(html).not.toContain(TOKEN)
  })
  it('clears the URL and does not POST until explicit confirmation', async () => {
    const state = await scenario('#' + TOKEN)
    expect(state.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', ROUTE)
    expect(state.confirm.hidden).toBe(false)
    expect(state.fetch).not.toHaveBeenCalled()
    await state.click()
    expect(state.fetch).toHaveBeenCalledExactlyOnceWith(ENDPOINT, expect.objectContaining({
      method: 'POST', credentials: 'omit', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
      body: JSON.stringify({ token: TOKEN }),
    }))
    expect(state.confirm.hidden).toBe(true)
    expect(state.status.textContent).toContain('اگر لینک معتبر و مربوط به عضویت فعلی بوده')
    await state.click()
    expect(state.fetch).toHaveBeenCalledOnce()
  })
  it('never sends malformed tokens or reveals membership identity', async () => {
    for (const invalid of ['', '#short', '#token=' + TOKEN, '#' + TOKEN + '?x=1', '#https://example.com', '#' + 'X'.repeat(44)]) {
      const state = await scenario(invalid)
      expect(state.replaceState).toHaveBeenCalledOnce()
      expect(state.confirm.hidden).toBe(true)
      expect(state.fetch).not.toHaveBeenCalled()
    }
  })
  it('does not report failure or malformed result as success and retries the same token', async () => {
    const state = await scenario('#' + TOKEN, { data: {} })
    await state.click()
    expect(state.status.textContent).toContain('نتیجهٔ درخواست تأیید نشد')
    expect(state.confirm.hidden).toBe(false)
    state.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ data: { processed: true } }) })
    await state.click()
    expect(state.fetch).toHaveBeenNthCalledWith(2, ENDPOINT, expect.objectContaining({ body: JSON.stringify({ token: TOKEN }) }))
    expect(state.confirm.hidden).toBe(true)
  })
  it('clears in-memory access on pagehide and prevents further confirmation', async () => {
    const state = await scenario('#' + TOKEN)
    expect(state.addEventListener.mock.calls[0][0]).toBe('pagehide')
    state.addEventListener.mock.calls[0][1]()
    expect(state.confirm.hidden).toBe(true)
    await state.click()
    expect(state.fetch).not.toHaveBeenCalled()
  })
})
