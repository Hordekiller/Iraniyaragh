import { HOMEPAGE_BANNER_SLOTS, type HomepageBannerImage, type HomepageBannerPublic } from '@iranyaragh/contracts'

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const text = (value: unknown, max: number, min = 1): value is string => typeof value === 'string' && value.length <= max && value.trim().length >= min

// Match the API CTA policy. Public image URLs may be HTTP on the local object
// storage development origin, but neither link accepts executable/data schemes.
function safeUrl(value: unknown, image = false): value is string {
  if (typeof value !== 'string' || /[\s\\]/u.test(value) || [...value].some(ch => ch.charCodeAt(0) < 32)) return false
  if (value.startsWith('/')) return !value.startsWith('//')
  try {
    const protocol = new URL(value).protocol
    return protocol === 'https:' || (image && protocol === 'http:')
  } catch { return false }
}

function dimensions(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function image(value: unknown): value is HomepageBannerImage {
  return object(value) && safeUrl(value.url, true) && dimensions(value.width) && dimensions(value.height)
}

function banner(value: unknown): value is HomepageBannerPublic {
  return object(value)
    && typeof value.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value.id)
    && text(value.title, 80) && (value.subtitle === null || text(value.subtitle, 160, 0))
    && text(value.ctaLabel, 40) && text(value.href, 500) && safeUrl(value.href)
    && text(value.imageAlt, 200) && image(value.desktopImage)
    && (value.mobileImage === null || image(value.mobileImage))
}

/** Fail closed on an invalid projection; an authoritative empty array remains valid. */
export function validatedHomepageHero(value: unknown): HomepageBannerPublic[] | null {
  if (!Array.isArray(value) || value.length > HOMEPAGE_BANNER_SLOTS || !value.every(banner)
    || new Set(value.map(item => item.id)).size !== value.length) return null
  // Serialize only the public contract fields, not an arbitrary upstream object.
  return value.map(({ id, title, subtitle, ctaLabel, href, imageAlt, desktopImage, mobileImage }) => ({
    id, title, subtitle, ctaLabel, href, imageAlt,
    desktopImage: { url: desktopImage.url, width: desktopImage.width, height: desktopImage.height },
    mobileImage: mobileImage === null ? null : { url: mobileImage.url, width: mobileImage.width, height: mobileImage.height },
  }))
}
