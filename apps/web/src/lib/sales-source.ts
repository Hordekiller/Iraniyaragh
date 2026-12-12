import type { SalesSource } from '@iranyaragh/contracts'
import { CONSENT_KEY } from '../components/analytics/analytics-policy'

const STORAGE_KEY = 'iranyaragh:sales-source'

export function sourceFromReferrer(referrer: string): SalesSource | undefined {
  try {
    const url = new URL(referrer)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    const host = url.hostname
    if (host === 'torob.com' || host.endsWith('.torob.com')) return 'TOROB'
    if (host === 'emalls.ir' || host.endsWith('.emalls.ir')) return 'EMALLS'
  } catch {
    return undefined
  }
  return undefined
}

export function keepSalesSource() {
  try {
    if (window.localStorage.getItem(CONSENT_KEY) !== 'accepted') {
      window.sessionStorage.removeItem(STORAGE_KEY)
      return
    }
    const source = sourceFromReferrer(document.referrer)
    if (source) window.sessionStorage.setItem(STORAGE_KEY, source)
  } catch {
    // Checkout is usable when browser storage or consent is unavailable.
  }
}

export function readSalesSource(): SalesSource | undefined {
  try {
    if (window.localStorage.getItem(CONSENT_KEY) !== 'accepted') return undefined
    const source = window.sessionStorage.getItem(STORAGE_KEY)
    return source === 'TOROB' || source === 'EMALLS' ? source : undefined
  } catch {
    return undefined
  }
}
