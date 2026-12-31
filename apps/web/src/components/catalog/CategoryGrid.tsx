'use client'

import { ArrowLeft, LayoutGrid } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ROUTES } from '../../lib/routes'
import type { CatalogCategory } from '../../services/catalog/types'

export function CategoryGrid({ categories, compact = false }: { categories: CatalogCategory[]; compact?: boolean }) {
  if (compact) return (
    <div className="mt-4 grid grid-cols-3 gap-2 min-[360px]:grid-cols-4 sm:grid-cols-5 lg:grid-cols-8 lg:gap-3">
      {categories.map(category => (
        <Link key={category.id} to={ROUTES.category(category.slug)} className="flex min-h-24 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-2 text-center hover:border-brand-700/40 focus-visible:outline-2 focus-visible:outline-brand-700">
          {category.image ? <img src={category.thumbnail?.url || category.image} width={56} height={56} alt="" className="size-12 rounded-lg object-contain" loading="lazy" decoding="async" onError={event => {
            // For incomplete/removed rendition objects, try the existing full projection once.
            if (category.thumbnail?.url && category.image && event.currentTarget.getAttribute('src') !== category.image) {
              event.currentTarget.setAttribute('src', category.image)
            }
          }} /> : <LayoutGrid aria-hidden="true" size={28} className="text-brand-700" />}
          <span className="text-xs font-bold leading-5 text-slate-900 [overflow-wrap:anywhere] lg:text-sm">{category.name}</span>
        </Link>
      ))}
    </div>
  )
  return (
    <div className="mt-5 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 lg:gap-4">
      {categories.map(category => (
        <Link key={category.id} to={ROUTES.category(category.slug)} className="group flex min-h-28 items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white p-4 hover:border-brand-700/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">
          <span className="font-bold text-slate-900">{category.name}</span>
          <ArrowLeft size={18} aria-hidden="true" className="shrink-0 text-brand-800" />
        </Link>
      ))}
    </div>
  )
}
