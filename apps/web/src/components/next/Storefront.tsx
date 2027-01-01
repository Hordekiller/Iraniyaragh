'use client'

import { useMemo, type ReactNode } from 'react'
import { Router, createPath, type Navigator } from 'react-router-dom'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ToastProvider } from '../feedback/Toast'
import { AuthProvider } from '../../state/AuthProvider'
import { CatalogProvider } from '../../state/CatalogProvider'
import { CartProvider } from '../../state/CartProvider'
import { AppLayout } from '../layout/AppLayout'
import { NavigationScrollReset } from './NavigationScrollReset'
import { ShopTelemetry } from '../shop/ShopTelemetry'
import { WishlistSync } from '../shop/WishlistSync'
import { BlogNavProvider } from '../../lib/blog-nav'
import type { StorefrontFooterPublic } from '@iranyaragh/contracts'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
import { FooterSettingsContext } from '../../lib/footer-settings-context'

/** Next owns navigation and server data; the existing customer islands keep their router contract. */
export function Storefront({ children, hasBlog = false, footerSettings = defaultStorefrontFooter(), consentNotice }: { children: ReactNode; hasBlog?: boolean; footerSettings?: StorefrontFooterPublic; consentNotice?: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const navigator = useMemo<Navigator>(() => ({
    createHref: to => typeof to === 'string' ? to : createPath(to),
    go: delta => window.history.go(delta),
    push: (to, state, options) => router.push(
      (typeof to === 'string' ? to : createPath(to)) + (state?.scrollToCategories ? '#categories' : ''),
      options?.preventScrollReset ? { scroll: false } : undefined,
    ),
    replace: (to, _state, options) => router.replace(
      typeof to === 'string' ? to : createPath(to),
      options?.preventScrollReset ? { scroll: false } : undefined,
    ),
  }), [router])
  return <Router location={{ pathname, search: search ? `?${search}` : '', hash: '' }} navigator={navigator}>
    <NavigationScrollReset />
    <ToastProvider><AuthProvider><CatalogProvider><CartProvider>
      <WishlistSync /><ShopTelemetry /><BlogNavProvider hasBlog={hasBlog}><FooterSettingsContext.Provider value={footerSettings}><AppLayout serverMetadata consentNotice={consentNotice}>{children}</AppLayout></FooterSettingsContext.Provider></BlogNavProvider>
    </CartProvider></CatalogProvider></AuthProvider></ToastProvider>
  </Router>
}
