import { ROUTES } from './routes'

export const COMPARISON_LIMIT = 4
export type ComparedProduct = Readonly<{ slug: string; name: string; image?: string }>

const STORAGE_KEY = 'iranyaragh:product-comparison'
const CHANGE_EVENT = 'iranyaragh:comparison-changed'
let temporarySelection: string | undefined

export function comparisonSlugs(value?: string | string[]): string[] {
  const values = typeof value === 'string' ? [value] : value ?? []
  return [...new Set(values.slice(0, COMPARISON_LIMIT).filter(slug => /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(slug) && slug.length <= 250))]
}

export function comparisonHref(slugs: string[], differencesOnly = false) {
  const query = new URLSearchParams()
  for (const slug of slugs) query.append('product', slug)
  if (differencesOnly) query.set('differences', '1')
  return slugs.length ? `${ROUTES.compare}?${query}` : ROUTES.compare
}

export function comparisonSnapshot() {
  if (temporarySelection !== undefined) return temporarySelection
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function comparedProducts(snapshot: string): ComparedProduct[] {
  if (!snapshot.startsWith('[')) {
    return comparisonSlugs(snapshot.split(',')).map(slug => ({ slug, name: slug }))
  }
  try {
    const parsed: unknown = JSON.parse(snapshot)
    if (!Array.isArray(parsed)) return []
    const products = new Map<string, ComparedProduct>()
    for (const entry of (parsed as unknown[]).slice(0, COMPARISON_LIMIT)) {
      if (!entry || typeof entry !== 'object') continue
      const value = entry as Partial<Record<keyof ComparedProduct, unknown>>
      if (typeof value.slug !== 'string' || !comparisonSlugs(value.slug).length || products.has(value.slug)) continue
      const name = typeof value.name === 'string' && value.name.trim() ? value.name.slice(0, 250) : value.slug
      const image = typeof value.image === 'string' && /^(https:\/\/|\/(?![/\\]))/u.test(value.image) ? value.image : undefined
      products.set(value.slug, { slug: value.slug, name, image })
    }
    return [...products.values()]
  } catch {
    return []
  }
}

export function setCompared(product: ComparedProduct, enabled: boolean): boolean {
  const current = comparedProducts(comparisonSnapshot())
  if (enabled && current.some(item => item.slug === product.slug)) return true
  if (enabled && current.length >= COMPARISON_LIMIT) return false
  saveComparison(enabled ? [...current, product] : current.filter(item => item.slug !== product.slug))
  return true
}

export function removeCompared(slugs: string[]) {
  saveComparison(comparedProducts(comparisonSnapshot()).filter(product => !slugs.includes(product.slug)))
}

export function clearComparison() {
  saveComparison([])
}

function saveComparison(products: ComparedProduct[]) {
  const next = JSON.stringify(products)
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
    temporarySelection = undefined
  } catch {
    temporarySelection = next
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function subscribeComparison(callback: () => void) {
  function storageChanged(event: StorageEvent) {
    if (event.key === STORAGE_KEY || event.key === null) callback()
  }

  window.addEventListener(CHANGE_EVENT, callback)
  window.addEventListener('storage', storageChanged)
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback)
    window.removeEventListener('storage', storageChanged)
  }
}
