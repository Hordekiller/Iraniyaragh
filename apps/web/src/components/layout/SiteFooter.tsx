import { Link } from 'react-router-dom'
import { ChevronDown, MapPin, Phone } from 'lucide-react'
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
import { FooterQuickLinks, FooterExtras } from './FooterLinks'

function currentJalaliYear(): number {
  const now = new Date()
  return gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).year
}

const hasContactBlock = HAS_SITE_PHONE || SITE_MOBILE !== null || SITE_ADDRESS_LINE !== null || SITE_POSTAL_CODE !== null

export function SiteFooter() {
  return (
    <footer className="mt-8 bg-white border-t border-slate-100">
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6">
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-sm py-3 text-sm font-bold group-open:border-b group-open:border-slate-100 text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800 [&::-webkit-details-marker]:hidden">
            اطلاعات و پیوندهای فروشگاه
            <ChevronDown size={18} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
          </summary>
          <div className="py-5 lg:py-10 grid gap-6 lg:gap-8 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <Link to={ROUTES.home} aria-label="بازگشت به صفحهٔ اصلی فروشگاه"><StoreBrandLogo variant="wordmark" loading="lazy" /></Link>
              <p className="mt-2 text-[13px] leading-7 text-slate-600">{SITE_TAGLINE}</p>
            </div>

            <FooterQuickLinks />

            <div className="border-t border-slate-100 pt-5 lg:col-span-3 lg:border-t-0 lg:pt-0">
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
              <FooterExtras />
              <a
                href="https://trustseal.enamad.ir/?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3"
                target="_blank"
                rel="noopener"
                referrerPolicy="origin"
                className="mt-6 inline-flex rounded-lg border border-slate-100 p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"
                aria-label="نماد اعتماد الکترونیکی ایرانی یراق؛ باز شدن در پنجرهٔ جدید"
              >
                <img
                  referrerPolicy="origin"
                  src="https://trustseal.enamad.ir/logo.aspx?id=8119011&Code=rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3"
                  alt="نماد اعتماد الکترونیکی ایرانی یراق"
                  width={128}
                  height={128}
                  loading="lazy"
                  decoding="async"
                  className="cursor-pointer object-contain"
                  {...{ code: 'rwTZwxgkNaMb5nO8mWJkYJWzTIGgPpV3' }}
                />
              </a>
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
