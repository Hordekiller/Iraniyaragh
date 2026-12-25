'use client'

import { useContext, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { jsonRequest } from '../../lib/auth/request'
import { ROUTES } from '../../lib/routes'
import { AuthContext } from '../../state/auth-context'

const LEGACY_NEWSLETTER_STORAGE_KEY = 'iranyaragh.newsletter.subscriptions.v1'
type PublicStatus = { channels: { sms: boolean; email: boolean }; consentVersion: string }

export function NewsletterStatus() {
  const auth = useContext(AuthContext)
  const section = useRef<HTMLElement | null>(null)
  const [ready, setReady] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const realSessionAvailable = !!auth && process.env.NEXT_PUBLIC_FIXTURE_AUTH !== 'true'
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_NEWSLETTER_STORAGE_KEY)
    } catch {
      // Storage may be unavailable; do not store membership or contact data.
    }
  }, [])
  useEffect(() => {
    if (!realSessionAvailable) return
    let cancelled = false
    let started = false
    let observer: IntersectionObserver | undefined
    function load() {
      if (started || cancelled) return
      started = true
      observer?.disconnect()
      void jsonRequest<PublicStatus>('/api/v1/notifications/newsletter/status', {
        baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
        credentials: 'omit',
        timeoutMs: 5000,
      }).then(({data}) => {
        if (!cancelled) setReady(data.channels.sms === true || data.channels.email === true)
      }).catch(() => { if (!cancelled) setFailed(true) })
    }
    // Below-the-fold metadata is loaded once per mount, not on focus or by polling.
    if (section.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) load() }, { rootMargin: '240px' })
      observer.observe(section.current)
    } else load()
    return () => { cancelled = true; observer?.disconnect() }
  }, [realSessionAvailable])

  const inactive = !realSessionAvailable || ready === false
  const title = inactive ? 'خبرنامه هنوز فعال نیست' : 'خبرنامه ایرانی یراق'
  return (
    <section ref={section} aria-labelledby="newsletter-status-title" className="max-w-[1280px] mx-auto px-4 lg:px-6 mt-6">
      <div className="rounded-[24px] lg:rounded-[28px] bg-slate-950 p-5 lg:p-7 text-white">
        <h2 id="newsletter-status-title" className="font-black text-[18px] lg:text-[20px]">{title}</h2>
        {inactive ? <p className="text-white/85 text-[13px] mt-1.5 leading-6">
          در حال حاضر عضویت جدید در خبرنامه در دسترس نیست. وضعیت سرویس پس از راه‌اندازی معتبر از همین بخش نمایش داده می‌شود.
        </p> : failed ? <p className="text-white/85 text-[13px] mt-1.5 leading-6">وضعیت سرویس خبرنامه تأیید نشد؛ لطفاً بعداً دوباره بررسی کنید.</p>
          : ready ? <>
            <p className="text-white/85 text-sm mt-2 leading-6">برای دریافت اختیاری خبرهای محصولات و پیشنهادهای فروشگاه، از طریق حساب کاربری مقصد تأییدشده و کانال دلخواه را انتخاب کنید. می‌توانید هر زمان عضویت را لغو کنید.</p>
            {auth?.restored && auth.state.phase !== 'authenticated' ? <button type="button" onClick={auth.open}
              className="mt-4 min-h-11 rounded-xl bg-white px-4 text-sm font-bold text-slate-950 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">
              ورود برای عضویت
            </button> : null}
          </> : <p className="text-white/85 text-[13px] mt-1.5 leading-6" role="status">در حال بررسی وضعیت خبرنامه…</p>}
        {auth?.restored && auth.state.phase === 'authenticated' && realSessionAvailable && <Link to={ROUTES.notifications}
          className="inline-flex mt-4 min-h-11 items-center rounded-xl bg-white px-4 text-sm font-bold text-slate-950 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950">
          مدیریت یا لغو عضویت خبرنامه
        </Link>}
      </div>
    </section>
  )
}
