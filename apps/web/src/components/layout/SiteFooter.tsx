import { useState, useRef, useEffect } from 'react'
import type { StorefrontTrustSeal, StorefrontContactsPublic, StorefrontTrustBadgePublic } from '@iranyaragh/contracts'
import { DEFAULT_STOREFRONT_TRUST_SEAL, isStorefrontTrustSeal } from '@iranyaragh/contracts/storefront-trust-seal.cjs'
import { jsonRequest } from '../../lib/auth/request'
import { Link } from 'react-router-dom'
import { ChevronDown, MapPin, Phone, ShoppingBag, UserRound } from 'lucide-react'
import {
  HAS_SITE_PHONE,
  SITE_ADDRESS_LINE,
  SITE_MOBILE,
  SITE_NAME,
  SITE_PHONE,
  SITE_PHONE_PERSIAN,
  SITE_POSTAL_CODE,
  SITE_TAGLINE,
} from '../../lib/site-config'
import { gregorianToJalali, toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { StoreBrandLogo } from '../brand/StoreBrandLogo'
import { useHasBlog } from '../../lib/blog-nav-context'

function currentJalaliYear(): number {
  const now = new Date()
  return gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).year
}

function safeBadge(value: unknown): value is StorefrontTrustBadgePublic {
  if (!value || typeof value !== 'object') return false
  const b = value as StorefrontTrustBadgePublic
  if (typeof b.id !== 'string' || typeof b.label !== 'string' || !b.label.trim() || typeof b.issuerDomain !== 'string' ||
    typeof b.verificationUrl !== 'string' || !b.image || typeof b.image.url !== 'string' ||
    !b.image.url.startsWith('/media/') || /[\\?#\s]/u.test(b.image.url) ||
    !Number.isSafeInteger(b.image.width) || b.image.width < 1 || !Number.isSafeInteger(b.image.height) || b.image.height < 1 ||
    (b.expiresAt !== null && (typeof b.expiresAt !== 'string' || !(Date.parse(b.expiresAt) > Date.now())))) return false
  try {
    const image = new URL(b.image.url, window.location.origin)
    if (!image.pathname.startsWith('/media/') || image.pathname !== b.image.url || image.origin !== window.location.origin) return false
    const href = new URL(b.verificationUrl)
    return href.protocol === 'https:' && !href.username && !href.password && !href.port &&
      href.hostname === b.issuerDomain && !/(?:^|\.)enamad\.ir$/u.test(href.hostname)
  } catch { return false }
}

const hasContactBlock = HAS_SITE_PHONE || SITE_MOBILE !== null || SITE_ADDRESS_LINE !== null || SITE_POSTAL_CODE !== null

export function SiteFooter() {
  const hasBlog = useHasBlog()
  const [seal, setSeal] = useState<StorefrontTrustSeal | null>(null)
  const [badges, setBadges] = useState<StorefrontTrustBadgePublic[]>([])
  useEffect(() => {
    const times = badges.flatMap(b => b.expiresAt ? [Date.parse(b.expiresAt)] : [])
    if (!times.length) return
    const timer = setTimeout(() => setBadges(items => items.filter(safeBadge)), Math.min(2147483647, Math.max(1, Math.min(...times) - Date.now())))
    return () => clearTimeout(timer)
  }, [badges])
  const [sealStatus, setSealStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  function readSeal(open: boolean) {
    if (!open) {
      pending.current?.abort()
      pending.current = null
      setSeal(null)
      setBadges([])
      setSealStatus('idle')
      return
    }
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setSealStatus('loading')
    const timeout = setTimeout(() => {
      if (pending.current === controller) {
        controller.abort()
        setSealStatus('error')
      }
    }, 3000)
    void jsonRequest<StorefrontContactsPublic>('/api/v1/catalog/storefront-contacts?includeTrustBadges=1', { signal: controller.signal, credentials: 'omit' })
      .then(({ data }) => {
        if (controller.signal.aborted) return
        if (!data || !Array.isArray(data.links)) throw new Error('Invalid public contacts')
        const value = data.trustSeal === undefined ? DEFAULT_STOREFRONT_TRUST_SEAL : data.trustSeal
        if (value !== null && !isStorefrontTrustSeal(value)) throw new Error('Invalid trust seal')
        setSeal(value)
        setBadges(Array.isArray(data.trustBadges) ? data.trustBadges.slice(0, 8).filter(safeBadge) : [])
        setSealStatus('idle')
      })
      .catch(() => { if (!controller.signal.aborted) setSealStatus('error') })
      .finally(() => clearTimeout(timeout))
  }
  const sealQuery = seal ? new URLSearchParams({ id: seal.id, Code: seal.code }).toString() : ''
  return (
    <footer className="mt-8 bg-white border-t border-slate-100">
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6">
        <details className="group" onToggle={event => readSeal(event.currentTarget.open)}>
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 text-sm font-bold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 [&::-webkit-details-marker]:hidden">
            اطلاعات و پیوندهای فروشگاه
            <ChevronDown size={18} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
          </summary>
          <div className="py-8 lg:py-10 grid gap-8 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <Link to={ROUTES.home} aria-label="بازگشت به صفحهٔ اصلی فروشگاه"><StoreBrandLogo variant="wordmark" loading="lazy" /></Link>
              <p className="mt-2 text-[13px] leading-7 text-slate-600">{SITE_TAGLINE}</p>
            </div>

            <nav aria-label="دسترسی‌های فروشگاه" className="lg:col-span-3">
              <h2 className="font-black text-sm text-slate-900">دسترسی سریع</h2>
              <ul className="mt-4 space-y-3 text-[13px] text-slate-600">
                <li><Link to={ROUTES.about} className="hover:text-brand-800 focus-visible:underline">دربارهٔ ایرانی یراق</Link></li>
                <li><Link to={ROUTES.contact} className="hover:text-brand-800 focus-visible:underline">تماس و پشتیبانی</Link></li>
                <li><Link to={ROUTES.categories} className="hover:text-brand-800 focus-visible:underline">دسته‌بندی کالاها</Link></li>
                <li><Link to={ROUTES.search} className="hover:text-brand-800 focus-visible:underline">جستجوی کالا</Link></li>
                <li><Link to={ROUTES.cart} className="inline-flex items-center gap-2 hover:text-brand-800 focus-visible:underline"><ShoppingBag size={15} aria-hidden="true" /> سبد خرید</Link></li>
                <li><Link to={ROUTES.account} className="inline-flex items-center gap-2 hover:text-brand-800 focus-visible:underline"><UserRound size={15} aria-hidden="true" /> حساب کاربری</Link></li>
                {hasBlog && <li><Link to={ROUTES.blog} className="hover:text-brand-800 focus-visible:underline">مقالات و راهنماها</Link></li>}
                <li><Link to={ROUTES.help} className="hover:text-brand-800 focus-visible:underline">راهنمای مشتری</Link></li>
                <li><Link to={ROUTES.privacy} className="hover:text-brand-800 focus-visible:underline">حریم خصوصی</Link></li>
                <li><Link to={ROUTES.terms} className="hover:text-brand-800 focus-visible:underline">قوانین و شرایط فروش</Link></li>
              </ul>
            </nav>

            <div className="lg:col-span-4">
              <h2 className="font-black text-sm text-slate-900">ارتباط با فروشگاه</h2>
              {hasContactBlock ? (
                <address className="mt-4 not-italic text-[13px] leading-7 text-slate-600">
                  {SITE_ADDRESS_LINE !== null && (
                    <div className="flex items-start gap-2"><MapPin size={16} aria-hidden="true" className="mt-1 shrink-0 text-brand-800" /> <span>نشانی تحویل حضوری: {SITE_ADDRESS_LINE}</span></div>
                  )}
                  {SITE_POSTAL_CODE !== null && <div>کد پستی: {toPersianDigits(SITE_POSTAL_CODE)}</div>}
                  {SITE_PHONE !== null && (
                    <a href={`tel:${SITE_PHONE}`} className="inline-flex items-center gap-2 hover:text-brand-800 focus-visible:underline" dir="ltr">
                      <Phone size={15} aria-hidden="true" /> {SITE_PHONE_PERSIAN}
                    </a>
                  )}
                  {SITE_MOBILE !== null && (
                    <div><a href={`tel:${SITE_MOBILE}`} className="inline-flex items-center gap-2 hover:text-brand-800 focus-visible:underline" dir="ltr">
                      <Phone size={15} aria-hidden="true" /> {toPersianDigits(SITE_MOBILE)} <span dir="rtl">(موبایل)</span>
                    </a></div>
                  )}
                </address>
              ) : (
                <p className="mt-4 text-[13px] leading-7 text-slate-500">
                  اطلاعات تماس فروشگاه هنوز منتشر نشده است.
                </p>
              )}
              {sealStatus !== 'idle' && <p role="status" className="mt-6 text-[13px] text-slate-500">{sealStatus === 'loading' ? 'در حال دریافت نماد اعتماد…' : 'دریافت نماد اعتماد انجام نشد. برای تلاش دوباره این بخش را ببندید و باز کنید.'}</p>}
              {seal && <a
                href={`https://trustseal.enamad.ir/?${sealQuery}`}
                target="_blank"
                rel="noopener"
                referrerPolicy="origin"
                className="mt-6 inline-flex rounded-lg border border-slate-100 p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
                aria-label="نماد اعتماد الکترونیکی ایرانی یراق؛ باز شدن در پنجرهٔ جدید"
              >
                <img
                  referrerPolicy="origin"
                  src={`https://trustseal.enamad.ir/logo.aspx?${sealQuery}`}
                  alt="نماد اعتماد الکترونیکی ایرانی یراق"
                  width={128}
                  height={128}
                  loading="lazy"
                  decoding="async"
                  className="cursor-pointer object-contain"
                  {...{ code: seal.code }}
                />
              </a>}
              {badges.length > 0 && <div className="mt-6 flex flex-wrap gap-3" aria-label="نشان‌های تأیید دیگر">
                {badges.map(badge => <a key={badge.id} href={badge.verificationUrl} target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center justify-center rounded-lg border border-slate-100 p-2 focus-visible:outline-2 focus-visible:outline-brand-800"
                  aria-label={`${badge.label}؛ استعلام رسمی، باز شدن در پنجرهٔ جدید`}>
                  <img src={badge.image.url} alt={badge.label} width={badge.image.width} height={badge.image.height} loading="lazy" decoding="async" className="h-24 w-24 object-contain" />
                </a>)}
              </div>}
            </div>
          </div>
        </details>
        <div className="border-t border-slate-100 py-5 text-xs text-slate-500">
          © {toPersianDigits(currentJalaliYear())} {SITE_NAME} — کلیه حقوق محفوظ است.
        </div>
      </div>
    </footer>
  )
}
