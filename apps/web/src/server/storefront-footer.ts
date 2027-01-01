import 'server-only'
import { cache } from 'react'
import type { StorefrontFooterPublic } from '@iranyaragh/contracts'
import { defaultStorefrontFooter, normalizeStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
import { apiOrigin } from './catalog'

export const storefrontFooter = cache(async (): Promise<StorefrontFooterPublic> => {
  if (process.env.APP_ENVIRONMENT === 'test' && process.env.NEXT_PUBLIC_FIXTURE_CATALOG === 'true') return defaultStorefrontFooter()
  try {
    // Shared Next.js data cache; no uncached root request or client polling.
    const response = await fetch(`${apiOrigin()}/api/v1/catalog/storefront-footer`, { credentials: 'omit', next: { revalidate: 60 }, signal: AbortSignal.timeout(1500) })
    if (!response.ok) return defaultStorefrontFooter()
    const payload = await response.json() as { data?: unknown }
    return normalizeStorefrontFooter(payload?.data) ?? defaultStorefrontFooter()
  } catch { return defaultStorefrontFooter() }
})
