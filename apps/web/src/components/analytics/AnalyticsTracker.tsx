'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { analyticsMeasurementId, CONSENT_EVENT, CONSENT_KEY, SETTINGS_EVENT, externalAnalyticsReferrer, publicAnalyticsPath } from './analytics-policy'

import { clearPendingFunnel, capturePublicFunnelSession, flushRevocation, funnelConsentActive, funnelChoice, funnelEnabled, grantFunnelFromClick, hasPendingRevocation, queueRevocation } from './ecommerce'

type Choice = 'accepted' | 'rejected' | 'pending' | 'loading'

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

function getChoice(): Choice {
  try {
    const saved = window.localStorage.getItem(CONSENT_KEY)
    if (saved === 'rejected' || hasPendingRevocation()) return 'rejected'
    const expanded = funnelEnabled()
    return saved === funnelChoice(expanded) || (!expanded && saved === funnelChoice(true)) ? 'accepted' : 'pending'
  } catch { return 'pending' }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CONSENT_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CONSENT_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

function disableCollection(disabled: boolean) {
  ;(window as unknown as Record<string, unknown>)[`ga-disable-${analyticsMeasurementId()}`] = disabled
  window.gtag?.('consent', 'update', { analytics_storage: disabled ? 'denied' : 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })
}

function configureTag(script: HTMLElement | null) {
  if (script?.dataset.configured === 'true') return true
  const gtag = window.gtag
  if (!gtag || getChoice() !== 'accepted') return false
  const publicPath = publicAnalyticsPath(window.location.pathname)
  if (!publicPath) return false
  gtag('js', new Date())
  gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' })
  gtag('config', analyticsMeasurementId(), {
    send_page_view: false,
    page_location: `${window.location.origin}${publicPath}`,
    page_referrer: externalAnalyticsReferrer(document.referrer, window.location.origin),
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  })
  if (script) script.dataset.configured = 'true'
  return true
}

export function AnalyticsTracker({ funnel = false }: { funnel?: boolean }) {
  const pathname = usePathname()
  const choice = useSyncExternalStore(subscribe, getChoice, () => 'loading')
  const [configured, setConfigured] = useState(false)
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const focusSettings = () => window.requestAnimationFrame(() => dialog.current?.focus())
    window.addEventListener(SETTINGS_EVENT, focusSettings)
    return () => window.removeEventListener(SETTINGS_EVENT, focusSettings)
  }, [])
  const lastTrackedPath = useRef<string | null>(null)
  const trackedFirstPage = useRef(false)

  useEffect(() => {
    const allowed = choice === 'accepted' && Boolean(publicAnalyticsPath(pathname))
    disableCollection(!allowed)
    if (choice === 'pending' || choice === 'rejected') clearPendingFunnel()
    if (!allowed) {
      lastTrackedPath.current = null
      return
    }
    window.dataLayer ??= []
    // Google tag commands are queued as Arguments objects, as in the official
    // gtag snippet. Plain arrays are not the same data-layer command format.
    // eslint-disable-next-line prefer-rest-params -- gtag.js requires the native Arguments object.
    window.gtag ??= function gtag() { window.dataLayer?.push(arguments) }
    const existing = document.getElementById('iraniyaragh-ga4')
    if (existing) {
      if (!configured) queueMicrotask(() => { if (configureTag(existing)) setConfigured(true) })
      return
    }
    const script = document.createElement('script')
    script.id = 'iraniyaragh-ga4'
    script.async = true
    // Keep the exact audited runtime asset; only the validated public ID can vary.
    const tag = new URL('https://www.googletagmanager.com/gtag/js?id=G-ERHW21LZXZ')
    tag.searchParams.set('id', analyticsMeasurementId())
    script.src = tag.href
    // Queue consent and send_page_view:false before gtag.js starts running.
    // Configuring only in onload allows its automatic initial page view to fire.
    if (configureTag(script)) queueMicrotask(() => setConfigured(true))
    script.onload = () => { script.dataset.loaded = 'true' }
    document.head.appendChild(script)
  }, [choice, configured, pathname])

  useEffect(() => {
    const publicPath = publicAnalyticsPath(pathname)
    if (choice !== 'accepted' || !configured || !publicPath || lastTrackedPath.current === publicPath) return
    lastTrackedPath.current = publicPath
    const firstEligibleReferrer = trackedFirstPage.current ? '' : externalAnalyticsReferrer(document.referrer, window.location.origin)
    trackedFirstPage.current = true
    window.gtag?.('event', 'page_view', {
      page_location: `${window.location.origin}${publicPath}`,
      page_path: publicPath,
      page_referrer: firstEligibleReferrer,
      page_title: document.title,
    })
    window.dispatchEvent(new Event('iraniyaragh:analytics-ready'))
    capturePublicFunnelSession()
  }, [choice, configured, pathname])

  const [consentNotice, setConsentNotice] = useState('')
  const [working, setWorking] = useState(false)
  const [renewalRequired, setRenewalRequired] = useState(false)
  const consentGeneration = useRef(0)
  useEffect(() => {
    if (!funnel || choice !== 'accepted') return
    let alive = true
    let inFlight = false
    async function check() {
      if (inFlight || document.hidden) return
      inFlight = true
      const generation = consentGeneration.current
      const active = await funnelConsentActive()
      inFlight = false
      if (alive && generation === consentGeneration.current && active !== null && getChoice() === 'accepted') setRenewalRequired(!active)
    }
    void check()
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      alive = false
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [funnel, choice, pathname])
  const waiting = 'رد آمار روی این مرورگر فعال است؛ ثبت آن روی سرور هنوز در انتظار اتصال است.'
  useEffect(() => {
    if (!funnel) return
    async function resume() {
      if (!hasPendingRevocation()) return
      setConsentNotice(waiting)
      if (await flushRevocation()) setConsentNotice('')
    }
    void resume()
    window.addEventListener('online', resume)
    return () => window.removeEventListener('online', resume)
  }, [funnel, waiting])

  function applyChoice(next: 'accepted' | 'rejected') {
    window.localStorage.setItem(CONSENT_KEY, next === 'accepted' ? funnelChoice(funnel) : next)
    if (next !== 'accepted') clearPendingFunnel()
    disableCollection(next !== 'accepted' || !publicAnalyticsPath(pathname) || !publicAnalyticsPath(window.location.pathname))
    if (next === 'accepted') {
      lastTrackedPath.current = null
      if (!configured && configureTag(document.getElementById('iraniyaragh-ga4'))) setConfigured(true)
    }
    window.dispatchEvent(new Event(CONSENT_EVENT))
  }

  async function saveChoice(next: 'accepted' | 'rejected') {
    if (!funnel) { applyChoice(next); return }
    if (next === 'rejected') {
      consentGeneration.current++
      setRenewalRequired(false)
      queueRevocation()
      applyChoice('rejected')
      setConsentNotice(waiting)
      if (await flushRevocation()) setConsentNotice('')
      return
    }
    if (working) return
    setWorking(true)
    const ok = await grantFunnelFromClick(() => { consentGeneration.current++; applyChoice('accepted'); setRenewalRequired(false); capturePublicFunnelSession() }, choice === 'accepted' && renewalRequired)
    setWorking(false)
    setConsentNotice(ok ? '' : 'رضایت آماری فعال نشد. اتصال را بررسی کنید یا گزینه رد را انتخاب کنید.')
  }

  return <>
    {consentNotice && <p role="status" dir="rtl" className="mx-auto max-w-2xl rounded-xl bg-white p-3 text-sm shadow">{consentNotice}</p>}
    {(choice === 'loading' || choice === 'pending' || (choice === 'accepted' && renewalRequired)) && <aside
      ref={dialog} tabIndex={-1} data-consent-preview={choice === 'loading' ? '' : undefined}
      inert={choice === 'loading'} role="dialog" aria-label="انتخاب آمار بازدید" className="mx-auto max-w-2xl border-b border-slate-200 bg-white px-3 py-2 text-right text-sm leading-6 text-slate-800" dir="rtl">
      <p>آیا با سنجش بازدیدهای عمومی{funnel && ' و رویدادهای خرید'} در Google Analytics موافقید؟</p>
      <details>
        <summary className="cursor-pointer font-medium text-brand-800 underline">جزئیات حریم خصوصی</summary>
        <p>فقط با رضایت شما فعال می‌شود. مسیرهای حساب، سبد خرید و تسویه‌حساب ثبت نمی‌شوند. {funnel && 'با پذیرش، بازدید کالا، شروع خرید و خرید تأییدشده نیز بدون مبلغ، نشانی، اطلاعات تماس یا شناسهٔ حساب اندازه‌گیری می‌شوند.'}</p>
      </details>
      {choice === 'accepted' && renewalRequired && <p>مجوز موقت سنجش خرید منقضی شده یا در دسترس نیست؛ برای فعال‌کردن دوباره به انتخاب صریح شما نیاز است.</p>}
      <div className="mt-1 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => saveChoice('accepted')} className="min-h-11 rounded-lg border border-slate-400 px-2 py-2 font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand-600">می‌پذیرم</button>
        <button type="button" onClick={() => saveChoice('rejected')} className="min-h-11 rounded-lg border border-slate-400 px-2 py-2 font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-brand-600">رد می‌کنم</button>
      </div>
    </aside>}
  </>
}
