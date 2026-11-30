import type { Metadata } from 'next'

export const STORE_NAME = 'ایرانی یراق'
export type SearchParams = Record<string, string | string[] | undefined>

/** Configured identity only: request Host/forwarded headers can never affect URLs. */
export function publicOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.PUBLIC_WEB_ORIGIN ?? (env.NODE_ENV !== 'production' ? 'http://localhost:3000' : '')
  let url: URL
  try { url = new URL(value) } catch { throw new Error('PUBLIC_WEB_ORIGIN is required and must be an absolute origin') }
  if (url.origin !== value || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('PUBLIC_WEB_ORIGIN must be an origin without path, credentials or trailing slash')
  if (env.NODE_ENV === 'production' && (url.protocol !== 'https:' || url.hostname.startsWith('www.') || url.port || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/u.test(url.hostname) || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/u.test(url.hostname))) throw new Error('PUBLIC_WEB_ORIGIN must be the configured HTTPS apex origin')
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid public origin protocol')
  return url.origin
}

export function isProductionDiscovery() { return process.env.APP_ENVIRONMENT === 'production' }

export function validSlug(slug: string): boolean {
  return slug.length <= 250 && slug === slug.normalize('NFC') && /^[a-z0-9\u0621-\u063A\u0641-\u0642\u0644-\u0648\u067E\u0686\u0698\u06A9\u06AF\u06CC\u06F0-\u06F9]+(?:-[a-z0-9\u0621-\u063A\u0641-\u0642\u0644-\u0648\u067E\u0686\u0698\u06A9\u06AF\u06CC\u06F0-\u06F9]+)*$/u.test(slug)
}
/** Next.js route params can retain percent encoding for non-ASCII segments. Decode once at the route boundary. */
export function decodedRouteSlug(value: string): string | null {
  try {
    const slug = decodeURIComponent(value)
    return validSlug(slug) ? slug : null
  } catch { return null }
}
export function entityPath(kind: 'products' | 'categories' | 'brands', slug: string) { return `/${kind}/${encodeURIComponent(slug)}` }
export function absolute(path: string) { return `${publicOrigin()}${path}` }
export function pageNumber(params: SearchParams): number | null {
  const value = params.page
  if (value === undefined) return 1
  return typeof value === 'string' && /^[1-9]\d{0,5}$/u.test(value) ? Number(value) : null
}
export function hasNonPageQuery(params: SearchParams) { return Object.keys(params).some(key => key !== 'page') }
/** Brand mark used when a page has no approved image of its own, so shares never render imageless. */
export const DEFAULT_SHARE_IMAGE_PATH = '/brand/wordmark-print.png?v=20261104'
/** A share image with its real dimensions and alt text so previews size and describe it correctly. */
export type ShareImage = { url: string; width?: number; height?: number; alt?: string }
export type ArticleMeta = { publishedTime: string; modifiedTime: string; tags: string[] }
function normalizedBrand(value: string) { return value.normalize('NFKC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/\s+/gu, ' ').trim() }
export function metadataFor({ title, description, path, indexable = true, image, article, rss, ogTitle, ogDescription }: { title: string; description: string; path: string; indexable?: boolean; image?: string | ShareImage; article?: ArticleMeta; rss?: boolean; ogTitle?: string | null; ogDescription?: string | null }): Metadata {
  const url = absolute(path)
  const shareImage: ShareImage = typeof image === 'string' ? { url: image } : image ?? { url: absolute(DEFAULT_SHARE_IMAGE_PATH), width: 1086, height: 370, alt: STORE_NAME }
  const pageTitle = title.trim() || STORE_NAME
  const fullTitle = normalizedBrand(pageTitle).endsWith(normalizedBrand(STORE_NAME)) ? pageTitle : `${pageTitle} | ${STORE_NAME}`
  const socialTitle = ogTitle?.trim() || pageTitle
  const socialDescription = ogDescription?.trim() || description
  return {
    title: fullTitle, description,
    alternates: { canonical: url, ...(rss ? { types: { 'application/rss+xml': absolute('/blog/feed.xml') } } : {}) },
    robots: { index: isProductionDiscovery() && indexable, follow: isProductionDiscovery(), ...(isProductionDiscovery() && indexable ? { googleBot: { index: true, follow: true, 'max-image-preview': 'large' as const, 'max-snippet': -1, 'max-video-preview': -1 } } : {}) },
    openGraph: { type: article ? 'article' : 'website', ...(article ? { publishedTime: article.publishedTime, modifiedTime: article.modifiedTime, tags: article.tags } : {}), locale: 'fa_IR', siteName: STORE_NAME, title: socialTitle, description: socialDescription, url, images: [shareImage] },
    twitter: { card: image ? 'summary_large_image' : 'summary', title: socialTitle, description: socialDescription, images: [shareImage] },
  }
}
