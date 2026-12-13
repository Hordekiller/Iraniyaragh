import { useContext, useSyncExternalStore } from 'react'
import type { PublicPromotion } from '@iranyaragh/contracts'
import { CartContext } from './cart-context'

const empty: PublicPromotion[] = []
const getEmpty = () => empty
const REFRESH_MS = 60_000
type CampaignApi = { getPublicPromotions(): Promise<PublicPromotion[]> }

function createStore(api: CampaignApi) {
  let items = empty
  let refreshAt = 0
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  function expire() {
    const current = items.filter(item => !item.endsAt || Date.parse(item.endsAt) > Date.now())
    if (items.length !== current.length) publish(current)
  }

  function publish(value: PublicPromotion[]) {
    items = value
    listeners.forEach(notify => notify())
  }

  function schedule() {
    clearTimeout(timer)
    if (!listeners.size) return
    const now = Date.now()
    const expiry = Math.min(...items.map(item => item.endsAt ? Date.parse(item.endsAt) : Infinity))
    const next = Math.min(expiry, pending ? Infinity : refreshAt)
    if (Number.isFinite(next)) timer = setTimeout(tick, Math.max(0, next - now))
  }

  function tick() {
    expire()
    if (!pending && Date.now() >= refreshAt) {
      pending = true
      void api.getPublicPromotions().then(value => {
        publish(value.filter(item => !item.endsAt || Date.parse(item.endsAt) > Date.now()))
      }).catch(() => publish(empty)).finally(() => {
        pending = false
        refreshAt = Date.now() + REFRESH_MS
        schedule()
      })
    }
    schedule()
  }

  return {
    snapshot: () => items,
    subscribe(notify: () => void) {
      listeners.add(notify)
      if (listeners.size === 1) tick()
      return () => {
        listeners.delete(notify)
        if (!listeners.size) clearTimeout(timer)
      }
    },
  }
}

const cache = new WeakMap<CampaignApi, ReturnType<typeof createStore>>()
const noSubscription = () => () => {}

function storeFor(api: CampaignApi) {
  let store = cache.get(api)
  if (!store) {
    store = createStore(api)
    cache.set(api, store)
  }
  return store
}

/** One request and expiry timer shared across the storefront's card grid. */
export function useCampaigns(): PublicPromotion[] {
  const api = useContext(CartContext)?.api
  const store = api ? storeFor(api) : null
  return useSyncExternalStore(store?.subscribe ?? noSubscription, store?.snapshot ?? getEmpty, getEmpty)
}
