'use client'

import { useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Scale } from 'lucide-react'
import { COMPARISON_LIMIT, comparisonHref, comparisonSnapshot, selectedComparisonSlugs, setCompared, subscribeComparison } from '../../lib/comparison'
import { toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'

function useComparison() {
  return selectedComparisonSlugs(useSyncExternalStore(subscribeComparison, comparisonSnapshot, () => ''))
}

export function CompareProductButton({ slug, name }: Readonly<{ slug: string; name: string }>) {
  const slugs = useComparison()
  const selected = slugs.includes(slug)
  const [limitReached, setLimitReached] = useState(false)
  const label = selected ? 'حذف از مقایسه' : 'افزودن به مقایسه'

  return <div>
    <button
      type="button"
      aria-label={`${label}، ${name}`}
      aria-pressed={selected}
      onClick={() => setLimitReached(!setCompared(slug, !selected))}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-bold text-orange-900 hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700"
    >
      <Scale size={16} aria-hidden="true" />
      {label}
    </button>
    {limitReached && slugs.length >= COMPARISON_LIMIT && !selected && <p role="status" className="text-xs text-red-800">برای افزودن کالای دیگر، یکی از کالاهای انتخاب‌شده را حذف کنید.</p>}
  </div>
}

export function ComparisonLink() {
  const slugs = useComparison()
  const { pathname } = useLocation()
  if (!slugs.length || pathname === ROUTES.compare) return null

  return <div className="border-b border-orange-100 bg-orange-50 px-4 text-center">
    <Link className="inline-flex min-h-11 items-center gap-2 font-bold text-orange-900 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700" to={comparisonHref(slugs)}>
      <Scale size={18} aria-hidden="true" />
      فهرست مقایسه ({toPersianDigits(slugs.length)})
    </Link>
  </div>
}

export function RemoveComparedProduct({ removeSlugs, slugs, name }: Readonly<{ removeSlugs: string[]; slugs: string[]; name?: string }>) {
  return <Link
    className="mt-1 inline-flex min-h-11 items-center text-sm text-orange-900 underline"
    to={comparisonHref(slugs.filter(item => !removeSlugs.includes(item)))}
    onClick={event => {
      if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        for (const slug of removeSlugs) setCompared(slug, false)
      }
    }}
    aria-label={name ? `حذف ${name} از مقایسه` : undefined}
  >{name ? 'حذف از مقایسه' : 'حذف کالاهای خارج از کاتالوگ'}</Link>
}
