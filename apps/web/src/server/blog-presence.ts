import type { BlogPublicList } from '@iranyaragh/contracts'

// Cache only the navigation flag. Article titles, links and images are never
// reused across renders. A failed lookup hides the link without serving stale data.
export function blogPresence(load: () => Promise<BlogPublicList | null>) {
  let until = 0
  let visible = false
  let pending: Promise<boolean> | undefined
  let generation = 0

  function observe(page: BlogPublicList | null) {
    generation++
    visible = (page?.meta.total ?? 0) > 0
    until = Date.now() + (page ? 5_000 : 500)
    return visible
  }

  function read(): Promise<boolean> {
    if (Date.now() < until) return Promise.resolve(visible)
    const started = generation
    pending ??= load().then(page => started === generation ? observe(page) : visible)
      .finally(() => { pending = undefined })
    return pending
  }

  return { read, observe }
}
