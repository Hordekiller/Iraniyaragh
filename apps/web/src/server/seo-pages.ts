import 'server-only'
import { cache } from 'react'
import { apiOrigin } from './catalog'
import { metadataFor } from './policy'

type PageOverride = { intro: string | null; seoTitle: string | null; seoDescription: string | null; seoOgTitle: string | null; seoOgDescription: string | null; image: { url: string; width: number; height: number } | null }
const empty: PageOverride = { intro: null, seoTitle: null, seoDescription: null, seoOgTitle: null, seoOgDescription: null, image: null }

/** Route-owned canonical and robots rules are never read from editable SEO data. */
export const pageSeo = cache(async (key: string): Promise<PageOverride> => {
  try {
    const response = await fetch(`${apiOrigin()}/api/v1/catalog/seo/pages/${encodeURIComponent(key)}`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(1500) })
    if (!response.ok) return empty
    const payload = await response.json() as { data?: Partial<PageOverride> }
    const text = payload.data?.intro
    const intro = typeof text === 'string' && text.trim() && text.length <= 300 && !/[<>\p{Cc}]/u.test(text) ? text : null
    return { intro, seoTitle: payload.data?.seoTitle ?? null, seoDescription: payload.data?.seoDescription ?? null, seoOgTitle: payload.data?.seoOgTitle ?? null, seoOgDescription: payload.data?.seoOgDescription ?? null, image: payload.data?.image ?? null }
  } catch { return empty }
})

type PageSeoDefaults = { title: string; description: string; path: string; indexable?: boolean; rss?: boolean }

/** Metadata and document schema share one published SEO snapshot; route identity and type stay code-owned. */
export async function resolvedPageSeo<T extends PageSeoDefaults>(key: string, defaults: T) {
  const override = await pageSeo(key)
  return {
    ...defaults,
    title: override.seoTitle?.trim() || defaults.title,
    description: override.seoDescription?.trim() || defaults.description,
    ogTitle: override.seoOgTitle,
    ogDescription: override.seoOgDescription,
    image: override.image ?? undefined,
    intro: override.intro,
  }
}

export async function pageMetadata(key: string, defaults: PageSeoDefaults) {
  return metadataFor(await resolvedPageSeo(key, defaults))
}
