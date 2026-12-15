import { useContext, useEffect, useState } from 'react'
import type { CommerceEstimate, CommerceEstimateInput, DeliveryDestination, DeliveryGeography } from '@iranyaragh/contracts'
import { AuthContext } from '../../state/auth-context'
import { useCart } from '../../state/cart-context'
import { AuthApiError } from '../../lib/auth/errors'
import { readDeliveryDestination, rememberDeliveryDestination } from '../../lib/delivery-destination'

export function useCommerceEstimate(basket: CommerceEstimateInput['basket'] | null, cartRevision?: string) {
  const auth = useContext(AuthContext)
  const { api } = useCart()
  const [destination, setDestination] = useState(readDeliveryDestination)
  const [geography, setGeography] = useState<DeliveryGeography | null>(null)
  const [entry, setEntry] = useState<{ key: string; value: CommerceEstimate } | null>(null)
  const [errorKey, setErrorKey] = useState('')
  const [retry, setRetry] = useState(0)
  const [geographyRetry, setGeographyRetry] = useState(0)
  const owner = auth?.state.phase === 'authenticated' ? 'customer' : 'guest'
  const encoded = basket && api?.getCommerceEstimate && auth?.restored
    ? JSON.stringify({ basket, destination } satisfies CommerceEstimateInput) : ''
  const key = `${auth?.identityVersion ?? 0}:${owner}:${cartRevision ?? ''}:${retry}:${encoded}`
  const value = entry?.key === key ? entry.value : null
  const needsGeography = value?.shipping?.state === 'CHOOSE_DESTINATION' || Boolean(destination)

  useEffect(() => {
    if (!encoded || !api?.getCommerceEstimate) return
    let cancelled = false
    const request = api.getCommerceEstimate.bind(api)
    const timer = window.setTimeout(() => {
      void request(JSON.parse(encoded) as CommerceEstimateInput, owner).then(result => {
        if (!cancelled) { setEntry({ key, value: result }); setErrorKey('') }
      }).catch(error => {
        if (cancelled) return
        if (error instanceof AuthApiError && error.code === 'SHIPPING_QUOTE_CHANGED') {
          rememberDeliveryDestination()
          setDestination(undefined)
          setGeographyRetry(count => count + 1)
        } else {
          setEntry(previous => previous?.key === key ? null : previous)
          setErrorKey(key)
        }
      })
    }, 225)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [api, encoded, key, owner])

  useEffect(() => {
    if (owner !== 'customer' || !encoded) return
    const refresh = () => { if (document.visibilityState === 'visible') setRetry(count => count + 1) }
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 60_000)
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer) }
  }, [encoded, owner])

  const [geographyFailed, setGeographyFailed] = useState(false)
  useEffect(() => {
    if (!needsGeography || !api?.getDeliveryGeography) return
    let cancelled = false
    void api.getDeliveryGeography().then(result => {
      if (!cancelled) { setGeography(result); setGeographyFailed(false) }
    }).catch(() => { if (!cancelled) setGeographyFailed(true) })
    return () => { cancelled = true }
  }, [api, needsGeography, geographyRetry])

  return {
    value, destination, geography, geographyFailed,
    retryGeography: () => setGeographyRetry(count => count + 1),
    selectDestination: (selected?: DeliveryDestination) => { rememberDeliveryDestination(selected); setDestination(selected) },
    failed: Boolean(encoded) && errorKey === key,
    pending: Boolean(encoded && !value && errorKey !== key),
    retry: () => setRetry(count => count + 1),
  }
}
