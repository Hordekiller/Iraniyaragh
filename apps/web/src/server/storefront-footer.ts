import 'server-only'
import { cache } from 'react'
import type { StorefrontFooterPublic } from '@iranyaragh/contracts'
import { defaultStorefrontFooter, normalizeStorefrontFooter, defaultStorefrontIdentity, normalizeStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs'
import { apiOrigin } from './catalog'

const defaults = (): StorefrontFooterPublic => ({ ...defaultStorefrontFooter(), identity: defaultStorefrontIdentity() })

export const storefrontFooter = cache(async (): Promise<StorefrontFooterPublic> => {
  if (process.env.APP_ENVIRONMENT === 'test' && process.env.NEXT_PUBLIC_FIXTURE_CATALOG === 'true') return defaults()
  try {
    // Shared Next.js data cache; no uncached root request or client polling.
    const response = await fetch(`${apiOrigin()}/api/v1/catalog/storefront-footer`, { credentials: 'omit', next: { revalidate: 60 }, signal: AbortSignal.timeout(1500) })
    if (!response.ok) return defaults()
    const payload = await response.json() as { data?: unknown }
    const layout = normalizeStorefrontFooter(payload?.data) ?? defaultStorefrontFooter()
    const identity = normalizeStorefrontIdentity((payload?.data as { identity?: unknown } | undefined)?.identity) ?? defaultStorefrontIdentity()
    return { ...layout, identity }
  } catch { return defaults() }
})
