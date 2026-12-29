import { analyticsMeasurementId, CONSENT_KEY, publicAnalyticsPath } from './analytics-policy'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'

const sessionKey = 'iraniyaragh_ga4_funnel_session_v1'
const funnelPolicy = 'accepted-funnel-v2'
const revokeKey = 'iraniyaragh_ga4_revoke_pending_v2'
const consentRoute = '/api/v1/orders/analytics/consent/'
const maxAge = 30 * 60 * 1000
type Signal = 'begin_checkout'

export function funnelEnabled() {
  return typeof document !== 'undefined' && document.body?.dataset.analyticsFunnel === 'enabled'
}
export function hasFunnelConsent() {
  try { return funnelEnabled() && localStorage.getItem(CONSENT_KEY) === funnelPolicy && !hasPendingRevocation() } catch { return false }
}
export function funnelChoice(enabled: boolean) { return enabled ? funnelPolicy : 'accepted' }

export function hasPendingRevocation() {
  try { return localStorage.getItem(revokeKey) === 'pending' } catch { return true }
}

export function queueRevocation() {
  try { localStorage.setItem(revokeKey, 'pending') } catch { /* collection still stops in the current tab */ }
}

async function consentRequest(action: 'grant' | 'revoke') {
  return fetch(consentRoute + action, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', keepalive: true,
    signal: AbortSignal.timeout(5000),
    ...(action === 'grant' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: funnelPolicy, measurementId: analyticsMeasurementId() }) } : {}),
  }).then(result => result.status === 204)
}

export async function flushRevocation(): Promise<boolean> {
  const revoke = async () => {
    if (!hasPendingRevocation()) return true
    if (!await consentRequest('revoke')) return false
    localStorage.removeItem(revokeKey)
    window.dispatchEvent(new Event('iraniyaragh:analytics-consent'))
    return true
  }
  try { return await (navigator.locks ? navigator.locks.request('iy-ga4-consent-v2', revoke) : revoke()) } catch { return false }
}

// Read only the current same-origin consent capability; no identifiers are returned.
export async function funnelConsentActive(): Promise<boolean | null> {
  try {
    const response = await fetch(consentRoute + 'status', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (response.status !== 200) return null
    const body = await response.json()
    return typeof body?.active === 'boolean' ? body.active : null
  } catch { return null }
}

export async function grantFunnelFromClick(apply: () => void, renew = false): Promise<boolean> {
  // A browser without an inter-tab lock cannot safely rotate the consent cookie.
  if (!navigator.locks) return false
  try {
    return await navigator.locks.request('iy-ga4-consent-v2', async () => {
      const before = localStorage.getItem(CONSENT_KEY)
      if (hasPendingRevocation()) return false
      if (renew) {
        if (before !== funnelPolicy || await funnelConsentActive() !== false ||
            hasPendingRevocation() || localStorage.getItem(CONSENT_KEY) !== before) return false
      } else if (before !== 'pending' && before !== null && before !== 'accepted' && before !== 'accepted-funnel-v1') return false
      if (!await consentRequest('grant') || hasPendingRevocation() || localStorage.getItem(CONSENT_KEY) !== before) return false
      apply()
      return true
    })
  } catch { return false }
}

export function clearPendingFunnel() {
  try { sessionStorage.removeItem(sessionKey) } catch { /* optional storage */ }
}

export function capturePublicFunnelSession() {
  if (!hasFunnelConsent() || !publicAnalyticsPath(window.location.pathname) || !window.gtag) return
  let client: string | undefined
  let session: number | undefined
  const save = () => {
    if (!hasFunnelConsent() || !client || !session) return
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ client, session, at: Date.now() })) } catch { /* optional storage */ }
  }
  window.gtag('get', analyticsMeasurementId(), 'client_id', (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{1,20}\.\d{1,20}$/.test(value)) return
    client = value
    save()
  })
  window.gtag('get', analyticsMeasurementId(), 'session_id', (value: unknown) => {
    if (typeof value !== 'string' && typeof value !== 'number') return
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 1) return
    session = parsed
    save()
  })
}

export function viewFunnelItem(variantId: string): boolean {
  if (!hasFunnelConsent() || !window.gtag || document.getElementById('iraniyaragh-ga4')?.dataset.configured !== 'true' ||
      !/^[a-z0-9_-]{1,128}$/i.test(variantId)) return false
  const path = publicAnalyticsPath(window.location.pathname)
  if (!path) return false
  window.gtag('event', 'view_item', {
    items: [{ item_id: variantId, quantity: 1 }],
    page_location: window.location.origin + path, page_referrer: '',
  })
  return true
}

export async function reportFunnelOrderSignal(request: AuthenticatedJsonRequest, orderId: string, event: Signal) {
  if (!funnelEnabled() || !/^[a-z0-9_-]{16,128}$/i.test(orderId)) return
  // Local browser diagnostics only. Never send a diagnostic request, even on rejection.
  if (!hasFunnelConsent()) return console.count('funnel:consent_suppressed')
  let submitting = false
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) ?? 'null')
    if (!value) return console.count('funnel:session_missing')
    if (typeof value.client !== 'string' || !/^\d{1,20}\.\d{1,20}$/.test(value.client) ||
        !Number.isSafeInteger(value.session) || value.session < 1 || !Number.isSafeInteger(value.at) ||
        value.at > Date.now()) return console.count('funnel:session_invalid')
    if (Date.now() - value.at >= maxAge) return console.count('funnel:session_expired')
    if (!hasFunnelConsent()) return
    submitting = true
    await request.forCurrentPrincipal()('/api/v1/orders/' + encodeURIComponent(orderId) + '/analytics', {
      method: 'POST', keepalive: true, timeoutMs: 4_000,
      json: { event, consent: funnelPolicy, clientId: value.client, sessionId: value.session },
    })
  } catch {
    console.count(submitting ? 'funnel:submission_failed' : 'funnel:session_unavailable')
  }
}
