'use client'

import { Routes, Route } from 'react-router-dom'
import type { PublicReviewList } from '@iranyaragh/contracts'
import type { CatalogProduct } from '../../services/catalog/types'
import { ProductPage } from '../../views/ProductPage'

/** Keep product-only interactive code out of the shared storefront boundary. */
export function ProductIsland({ product, reviews = null }: { product: CatalogProduct; reviews?: PublicReviewList | null }) {
  return <Routes><Route path="/products/:slug" element={<ProductPage initialProduct={product} initialReviews={reviews} serverStructuredData />} /></Routes>
}
