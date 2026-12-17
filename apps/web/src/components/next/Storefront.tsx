'use client'

import { useMemo, type ReactNode } from 'react'
import { Router, createPath, type Navigator, Routes, Route } from 'react-router-dom'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { ToastProvider } from '../feedback/Toast'
import { AuthProvider } from '../../state/AuthProvider'
import { CatalogProvider } from '../../state/CatalogProvider'
import { CartProvider } from '../../state/CartProvider'
import { AppLayout } from '../layout/AppLayout'
import { ProductPage } from '../../views/ProductPage'
import type { PublicReviewList } from '@iranyaragh/contracts'
import type { CatalogProduct } from '../../services/catalog/types'
import { NavigationScrollReset } from './NavigationScrollReset'
import { ShopTelemetry } from '../shop/ShopTelemetry'
import { WishlistSync } from '../shop/WishlistSync'
import { BlogNavProvider } from '../../lib/blog-nav'

/** Next owns navigation and server data; the existing customer islands keep their router contract. */
export function Storefront({ children, hasBlog = false }: { children: ReactNode; hasBlog?: boolean }) {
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
      <WishlistSync /><ShopTelemetry /><BlogNavProvider hasBlog={hasBlog}><AppLayout serverMetadata>{children}</AppLayout></BlogNavProvider>
    </CartProvider></CatalogProvider></AuthProvider></ToastProvider>
  </Router>
}

export function ProductIsland({ product, reviews = null }: { product: CatalogProduct; reviews?: PublicReviewList | null }) {
  return <Routes><Route path="/products/:slug" element={<ProductPage initialProduct={product} initialReviews={reviews} serverStructuredData />} /></Routes>
}
