export const ANALYTICS_MEASUREMENT_ID = 'G-ERHW21LZXZ'
export function analyticsRuntimeConfig(env: Readonly<Record<string, string | undefined>>) {
  const measurementId = env.GA4_FUNNEL_MEASUREMENT_ID
  const staging = env.GA4_FUNNEL_STAGING_MODE === 'true'
  const funnel = env.GA4_FUNNEL_ENABLED === 'true' && env.GA4_FUNNEL_PRIVACY_APPROVED === 'true' &&
    typeof measurementId === 'string' && /^G-[A-Z0-9]{6,20}$/.test(measurementId) &&
    (!staging || measurementId !== ANALYTICS_MEASUREMENT_ID)
  return { funnel, measurementId: funnel ? measurementId : undefined, loadTag: !staging || funnel }
}
export function analyticsMeasurementId() {
  const configured = typeof document !== 'undefined' && document.body?.dataset.analyticsMeasurementId
  return typeof configured === 'string' && /^G-[A-Z0-9]{6,20}$/.test(configured) ? configured : ANALYTICS_MEASUREMENT_ID
}
export const CONSENT_KEY = 'iraniyaragh_analytics_consent'
export const SETTINGS_EVENT = 'iraniyaragh:analytics-settings'
export const CONSENT_EVENT = 'iraniyaragh:analytics-consent'

function publicSlug(value: string) {
  try {
    const slug = decodeURIComponent(value)
    return slug.length <= 250 && slug === slug.normalize('NFC') && /^[a-z0-9\u0621-\u063A\u0641-\u0642\u0644-\u0648\u067E\u0686\u0698\u06A9\u06AF\u06CC\u06F0-\u06F9]+(?:-[a-z0-9\u0621-\u063A\u0641-\u0642\u0644-\u0648\u067E\u0686\u0698\u06A9\u06AF\u06CC\u06F0-\u06F9]+)*$/u.test(slug)
  } catch { return false }
}

/** Never measure orders, identities, cart or checkout paths. */
export function publicAnalyticsPath(pathname: string): string | null {
  if (pathname === '/') return pathname
  if (/^\/(?:shop|catalog|bestsellers|categories|brands|blog|help|contact|about|custom-doors)\/?$/i.test(pathname)) return pathname
  const match = /^\/(?:products|categories|brands|blog|help|policies)\/([^/]+)\/?$/i.exec(pathname)
  if (match && publicSlug(match[1])) return pathname
  return null
}

export function openAnalyticsSettings() {
  window.localStorage.setItem(CONSENT_KEY, 'pending')
  window.dispatchEvent(new Event(SETTINGS_EVENT))
  window.dispatchEvent(new Event(CONSENT_EVENT))
}

/** Preserve acquisition origin without copying URL paths, queries, or fragments. */
export function externalAnalyticsReferrer(referrer: string, siteOrigin: string): string {
  if (!referrer || referrer.length > 4096) return ''
  try {
    const source = new URL(referrer)
    const site = new URL(siteOrigin)
    if (!['https:', 'http:'].includes(source.protocol) || source.username || source.password) return ''
    if (source.hostname === site.hostname || source.hostname.endsWith('.' + site.hostname) ||
        site.hostname.endsWith('.' + source.hostname)) return ''
    return source.origin + '/'
  } catch { return '' }
}
