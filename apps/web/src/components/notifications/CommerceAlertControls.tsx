'use client'

import { useEffect, useRef, useState } from 'react'
import type { CommerceAlertPreferences, CommerceWatchKind } from '@iranyaragh/contracts'
import { useAuth } from '../../state/auth-context'

const endpoint = '/api/v1/notifications/commerce'
const buttonClass = 'min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'
type Change = { target: string; input: { enabled: boolean; kind?: CommerceWatchKind }; key: string }

function useAlertPreferences() {
  const auth = useAuth()
  const { request, identityVersion } = auth
  const authenticated = auth.state.phase === 'authenticated'
  const [data, setData] = useState<{ identity: number; preferences: CommerceAlertPreferences }>()
  const [usedKey, setUsedKey] = useState<Change | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  useEffect(() => {
    if (!authenticated) return
    let live = true
    request.forCurrentPrincipal()<{ preferences: CommerceAlertPreferences }>(endpoint).then(result => {
      if (live) setData({ identity: identityVersion, preferences: result.data.preferences })
    }, () => {
      if (live) setError(true)
    })
    return () => { live = false }
  }, [authenticated, identityVersion, request])

  async function change(target: string, input: Change['input']) {
    if (inFlight.current) return
    inFlight.current = true
    const command = usedKey?.target === target && usedKey.input.kind === input.kind && usedKey.input.enabled === input.enabled ?
      usedKey : { target, input, key: `commerce-alert-${crypto.randomUUID()}` }
    setBusy(true)
    setError(false)
    setUsedKey(command)
    try {
      const result = await request.forCurrentPrincipal()<{ preferences: CommerceAlertPreferences }>(endpoint + target, {
        method: 'PUT', json: input, headers: { 'Idempotency-Key': command.key },
      })
      setData({ identity: identityVersion, preferences: result.data.preferences })
      setUsedKey(null)
    } catch {
      setError(true)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return { preferences: data?.identity === identityVersion ? data.preferences : undefined, error, busy, change }
}

export function ProductAlertControls({ variantId, outOfStock }: Readonly<{ variantId: string; outOfStock: boolean }>) {
  const { preferences, error, busy, change } = useAlertPreferences()
  if (!preferences) return null
  const watched = (kind: CommerceWatchKind) => preferences.watches.some(item => item.variantId === variantId && item.kind === kind)
  const toggle = (kind: CommerceWatchKind) => void change(`/watch/${encodeURIComponent(variantId)}`, { enabled: !watched(kind), kind })
  const showStock = watched('STOCK') || (outOfStock && preferences.enabled.stock)
  const showPrice = watched('PRICE') || preferences.enabled.price
  if (!showStock && !showPrice) return null
  return <div data-help="product-alerts" className="mt-3 flex flex-wrap gap-2">
    {showStock && <button type="button" aria-pressed={watched('STOCK')} className={buttonClass} disabled={busy} onClick={() => toggle('STOCK')}>{watched('STOCK') ? 'لغو اعلان موجودی' : 'موجود شد خبرم کن'}</button>}
    {showPrice && <button type="button" aria-pressed={watched('PRICE')} className={buttonClass} disabled={busy} onClick={() => toggle('PRICE')}>{watched('PRICE') ? 'لغو اعلان قیمت' : 'قیمت کم شد خبرم کن'}</button>}
    <p className="w-full text-xs leading-5 text-slate-600">اعلان در حساب کاربری شما ثبت می‌شود. در صورت فعال بودن سرویس و رضایت جداگانه برای خبرنامهٔ پیامکی، ممکن است پیامک هم دریافت کنید.</p>
    {error && <p role="alert" className="text-sm text-red-800">تغییر اعلان تأیید نشد. وضعیت کالا را بررسی کنید و دوباره تلاش کنید.</p>}
  </div>
}

export function CartReminderControls() {
  const { preferences, error, busy, change } = useAlertPreferences()
  if (!preferences || (!preferences.enabled.cart && !preferences.cart)) return null
  return <section className="my-4 rounded-xl border border-slate-200 p-4" aria-label="یادآوری سبد خرید">
    <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
      <input type="checkbox" checked={preferences.cart} disabled={busy} onChange={event => void change('/cart', { enabled: event.target.checked })} />
      یادآوری سبد خرید در همین صندوق اعلان
    </label>
    <p className="text-xs leading-5 text-slate-600">دریافت پیامک علاوه بر این اعلان، به فعال بودن سرویس و رضایت جداگانه برای خبرنامهٔ پیامکی نیاز دارد.</p>
    {error && <p role="alert" className="text-sm text-red-800">تغییر تنظیمات تأیید نشد. دوباره تلاش کنید.</p>}
  </section>
}
