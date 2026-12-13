'use client'

import { useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Scale, X } from 'lucide-react'
import { clearComparison, COMPARISON_LIMIT, comparedProducts, comparisonHref, comparisonSnapshot, removeCompared, setCompared, subscribeComparison, type ComparedProduct } from '../../lib/comparison'
import { toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'

function useComparison() {
  return comparedProducts(useSyncExternalStore(subscribeComparison, comparisonSnapshot, () => ''))
}

export function CompareProductButton(product: ComparedProduct) {
  const selection = useSyncExternalStore(subscribeComparison, () => {
    const products = comparedProducts(comparisonSnapshot())
    if (products.some(item => item.slug === product.slug)) return 'selected'
    return products.length >= COMPARISON_LIMIT ? 'full' : 'available'
  }, () => null)
  const selected = selection === 'selected'
  const [limitReached, setLimitReached] = useState(false)
  const label = selected ? 'حذف از مقایسه' : 'افزودن به مقایسه'

  return <div>
    <button
      type="button"
      aria-label={`${label}، ${product.name}`}
      aria-pressed={selected}
      disabled={selection === null}
      onClick={() => setLimitReached(!setCompared(product, !selected))}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-bold text-orange-900 hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700"
    >
      <Scale size={16} aria-hidden="true" />
      {label}
    </button>
    {limitReached && selection === 'full' && <p role="status" className="text-xs text-red-800">برای افزودن کالای دیگر، یکی از کالاهای انتخاب‌شده را حذف کنید.</p>}
  </div>
}

export function ComparisonLink() {
  const products = useComparison()
  const { pathname } = useLocation()
  if (!products.length || pathname === ROUTES.compare) return null

  const label = `فهرست مقایسه (${toPersianDigits(products.length)})`
  const actionClass = 'inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg px-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-orange-700 sm:px-3'
  return <section aria-label="کالاهای انتخاب‌شده برای مقایسه" className="px-2 pb-2 lg:px-6">
    <div className="mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-xl border border-orange-200 bg-white px-2 py-1 shadow-sm">
      <span className="shrink-0 text-xs font-bold text-slate-800" role="status">{toPersianDigits(products.length)} کالا</span>
      <ul className="flex flex-wrap items-center justify-center gap-1">
        {products.map(product => <li key={product.slug}>
          <button type="button" aria-label={`حذف ${product.name} از فهرست مقایسه`} title={`حذف ${product.name}`} onClick={() => removeCompared([product.slug])} className="relative grid size-11 place-items-center rounded-lg bg-slate-50 hover:bg-orange-100 focus-visible:outline-2 focus-visible:outline-orange-700">
            {product.image ? <img src={product.image} alt="" width={32} height={32} className="size-8 object-contain" /> : <Scale size={17} aria-hidden="true" />}
            <X aria-hidden="true" size={12} className="absolute end-0 top-0 rounded-full bg-slate-800 text-white" />
          </button>
        </li>)}
      </ul>
      {products.length >= 2
        ? <Link aria-label={label} to={comparisonHref(products.map(product => product.slug))} className={`${actionClass} bg-orange-800 text-white hover:bg-orange-900`}>مقایسه</Link>
        : <button type="button" disabled title="برای مقایسه دو کالا انتخاب کنید" className={`${actionClass} bg-slate-100 text-slate-600`}>مقایسه</button>}
      <button type="button" onClick={clearComparison} className={`${actionClass} text-slate-700 hover:bg-slate-100`} aria-label="پاک کردن فهرست مقایسه">پاک کردن</button>
    </div>
  </section>
}

export function RemoveComparedProduct({ removeSlugs, slugs, name, differencesOnly }: Readonly<{ removeSlugs: string[]; slugs: string[]; name?: string; differencesOnly?: boolean }>) {
  return <Link
    className="mt-1 inline-flex min-h-11 items-center text-sm text-orange-900 underline"
    to={comparisonHref(slugs.filter(item => !removeSlugs.includes(item)), differencesOnly)}
    onClick={event => {
      if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        removeCompared(removeSlugs)
      }
    }}
    aria-label={name ? `حذف ${name} از مقایسه` : undefined}
  >{name ? 'حذف از مقایسه' : 'حذف کالاهای خارج از کاتالوگ'}</Link>
}
