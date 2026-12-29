import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'
import { ANALYTICS_MEASUREMENT_ID, analyticsRuntimeConfig, CONSENT_KEY } from './analytics-policy'
import { capturePublicFunnelSession, clearPendingFunnel, flushRevocation, funnelChoice, grantFunnelFromClick, hasPendingRevocation, queueRevocation, reportFunnelOrderSignal, viewFunnelItem } from './ecommerce'

function requestMock() {
  const fn = vi.fn()
  return Object.assign(fn, { forCurrentPrincipal: () => fn }) as unknown as AuthenticatedJsonRequest
}
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState({}, '', '/products/test?private_query=secret')
  window.gtag = vi.fn((...args: unknown[]) => {
    if (args[0] === 'get') (args[3] as (value: unknown) => void)(args[2] === 'client_id' ? '123.456' : 789)
  })
  const script = document.createElement('script')
  script.id = 'iraniyaragh-ga4'
  script.dataset.configured = 'true'
  document.body.append(script)
  document.body.dataset.analyticsFunnel = 'enabled'
  localStorage.setItem(CONSENT_KEY, funnelChoice(true))
})
afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'locks')
  document.getElementById('iraniyaragh-ga4')?.remove()
  delete document.body.dataset.analyticsFunnel
  window.history.replaceState({}, '', '/')
})
describe('opt-in ecommerce transport', () => {
  it('does not send with the flag off or before updated consent', () => {
    localStorage.setItem(CONSENT_KEY, 'accepted')
    expect(viewFunnelItem('public-variant')).toBe(false)
    localStorage.setItem(CONSENT_KEY, funnelChoice(true))
    delete document.body.dataset.analyticsFunnel
    expect(viewFunnelItem('public-variant')).toBe(false)
    expect(window.gtag).not.toHaveBeenCalled()
  })
  it('sends an item view without the URL query and submits consented checkout context first-party without waiting for another page', async () => {
    capturePublicFunnelSession()
    expect(viewFunnelItem('public-variant')).toBe(true)
    const req = requestMock()
    window.history.replaceState({}, '', '/checkout?private=secret')
    await reportFunnelOrderSignal(req, 'verified-order-123456789', 'begin_checkout')
    expect(req).toHaveBeenCalledTimes(1)
    expect(req).toHaveBeenLastCalledWith('/api/v1/orders/verified-order-123456789/analytics', {
      method: 'POST', keepalive: true, timeoutMs: 4_000, json: { event: 'begin_checkout', consent: 'accepted-funnel-v2', clientId: '123.456', sessionId: 789 },
    })
    expect(JSON.stringify(vi.mocked(window.gtag!).mock.calls.filter(x => x[0] === 'event'))).not.toMatch(/secret|checkout|verified-order/u)
  })
  it('does not submit without previously captured consented metadata or after rejection', async () => {
    const req = requestMock()
    await reportFunnelOrderSignal(req, 'verified-order-123456789', 'begin_checkout')
    capturePublicFunnelSession()
    localStorage.setItem(CONSENT_KEY, 'rejected')
    clearPendingFunnel()
    await reportFunnelOrderSignal(req, 'verified-order-123456789', 'begin_checkout')
    expect(req).not.toHaveBeenCalled()
  })
})

describe('first-party consent generation', () => {
  function stubBrowser(fetcher: typeof fetch) {
    let tail: Promise<unknown> = Promise.resolve()
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
      request: (_name: string, fn: () => Promise<unknown>) => {
        const next = tail.then(fn)
        tail = next.catch(() => {})
        return next
      },
    } })
    vi.stubGlobal('fetch', fetcher)
  }

  it('blocks collection immediately and retries logged-out revocation on reconnect', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ status: 204 } as Response)
    stubBrowser(fetcher)
    queueRevocation()
    localStorage.setItem(CONSENT_KEY, 'rejected')
    expect(viewFunnelItem('public-variant')).toBe(false)
    expect(await flushRevocation()).toBe(false)
    expect(hasPendingRevocation()).toBe(true)
    expect(await grantFunnelFromClick(vi.fn())).toBe(false)
    expect(await flushRevocation()).toBe(true)
    expect(hasPendingRevocation()).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenLastCalledWith('/api/v1/orders/analytics/consent/revoke', expect.objectContaining({
      method: 'POST', credentials: 'same-origin',
    }))
    expect(await grantFunnelFromClick(vi.fn())).toBe(false)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('does not stale-regrant if a second tab rejects during an in-flight grant', async () => {
    let resolve!: (response: Response) => void
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(ok => { resolve = ok }))
      .mockResolvedValueOnce({ status: 204 } as Response)
    stubBrowser(fetcher)
    localStorage.setItem(CONSENT_KEY, 'pending')
    const accepted = vi.fn()
    const grant = grantFunnelFromClick(accepted)
    await Promise.resolve()
    queueRevocation()
    localStorage.setItem(CONSENT_KEY, 'rejected')
    const revoke = flushRevocation()
    resolve({ status: 204 } as Response)
    expect(await grant).toBe(false)
    expect(await revoke).toBe(true)
    expect(accepted).not.toHaveBeenCalled()
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/orders/analytics/consent/grant', '/api/v1/orders/analytics/consent/revoke',
    ])
  })
})

it('keeps production defaults and never bootstraps the production tag in staging mode', () => {
  expect(analyticsRuntimeConfig({})).toEqual({ funnel: false, measurementId: undefined, loadTag: true })
  const opt = { GA4_FUNNEL_STAGING_MODE: 'true', GA4_FUNNEL_ENABLED: 'true', GA4_FUNNEL_PRIVACY_APPROVED: 'true' }
  for (const id of [undefined, 'unsafe', ANALYTICS_MEASUREMENT_ID]) {
    expect(analyticsRuntimeConfig({ ...opt, GA4_FUNNEL_MEASUREMENT_ID: id }).loadTag).toBe(false)
  }
  const qa = { ...opt, GA4_FUNNEL_MEASUREMENT_ID: 'G-TEST123456' }
  expect(analyticsRuntimeConfig({ ...qa, GA4_FUNNEL_PRIVACY_APPROVED: 'false' }).loadTag).toBe(false)
  expect(analyticsRuntimeConfig(qa)).toEqual({ funnel: true, measurementId: 'G-TEST123456', loadTag: true })
})

it('keeps missing, malformed, expired and failed session diagnostics local and identifier-free', async () => {
  const count = vi.spyOn(console, 'count').mockImplementation(() => {})
  const req = requestMock()
  const submit = () => reportFunnelOrderSignal(req, 'verified-order-123456789', 'begin_checkout')
  const key = 'iraniyaragh_ga4_funnel_session_v1'
  try {
    window.gtag = undefined
    capturePublicFunnelSession()
    await submit()
    sessionStorage.setItem(key, '{')
    await submit()
    sessionStorage.setItem(key, '{}')
    await submit()
    sessionStorage.setItem(key, JSON.stringify({client:'123.456',session:789,at:Date.now()-1_800_000}))
    await submit()
    expect(req).not.toHaveBeenCalled()
    sessionStorage.setItem(key, JSON.stringify({client:'123.456',session:789,at:Date.now()}))
    vi.mocked(req).mockRejectedValueOnce(new Error('private'))
    await submit()
    localStorage.setItem(CONSENT_KEY,'rejected')
    await submit()
    expect(req).toHaveBeenCalledTimes(1)
    expect(count.mock.calls.flat()).toEqual(['funnel:session_missing','funnel:session_unavailable',
      'funnel:session_invalid','funnel:session_expired','funnel:submission_failed','funnel:consent_suppressed'])
  } finally { count.mockRestore() }
})
