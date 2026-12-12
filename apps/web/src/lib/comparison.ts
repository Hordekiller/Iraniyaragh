import { ROUTES } from './routes'

export const COMPARISON_LIMIT = 4
const STORAGE_KEY = 'iranyaragh:product-comparison'
const CHANGE_EVENT = 'iranyaragh:comparison-changed'
let temporarySelection: string | undefined

export function comparisonSlugs(value?: string | string[]): string[] {
  const values = typeof value === 'string' ? [value] : value ?? []
  return [...new Set(values.slice(0, COMPARISON_LIMIT).filter(slug => /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(slug) && slug.length <= 250))]
}

export function comparisonHref(slugs: string[]) {
  const query = new URLSearchParams()
  for (const slug of slugs) query.append('product', slug)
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

export function selectedComparisonSlugs(snapshot = comparisonSnapshot()) {
  return comparisonSlugs(snapshot.split(','))
}

export function setCompared(slug: string, enabled: boolean): boolean {
  const current = selectedComparisonSlugs()
  if (enabled && current.includes(slug)) return true
  if (enabled && current.length >= COMPARISON_LIMIT) return false
  const next = (enabled ? [...current, slug] : current.filter(item => item !== slug)).join(',')
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
    temporarySelection = undefined
  } catch {
    temporarySelection = next
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
  return true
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
