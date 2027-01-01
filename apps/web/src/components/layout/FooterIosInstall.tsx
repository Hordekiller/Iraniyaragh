import { useState, useSyncExternalStore } from 'react'
import { ChevronDown, Smartphone } from 'lucide-react'
import type { FooterIosInstall as IosInstallConfig } from '@iranyaragh/contracts'

const query = '(display-mode: standalone)'
function isIosBrowser() {
  const nav = navigator as Navigator & { standalone?: boolean }
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
  return ios && nav.standalone !== true && window.matchMedia?.(query).matches !== true
}
const unavailable = () => false
function subscribe(notify: () => void) {
  const media = window.matchMedia?.(query)
  if (!media) return () => undefined
  if (media.addEventListener) {
    media.addEventListener('change', notify)
    return () => media.removeEventListener('change', notify)
  }
  media.addListener(notify)
  return () => media.removeListener(notify)
}

/** No automatic prompt, navigation, external store link or service worker. */
export function FooterIosInstall({ config }: { config: IosInstallConfig }) {
  const ios = useSyncExternalStore(subscribe, isIosBrowser, unavailable)
  const [expanded, setExpanded] = useState(false)
  if (!config.enabled || !ios) return null
  return <section className="mt-4 space-y-2" aria-label="راهنمای نصب در آیفون و آیپد">
    <button type="button" aria-expanded={expanded} aria-controls="footer-ios-instructions" onClick={() => setExpanded(value => !value)}
      className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-brand-100 bg-brand-50 px-2 py-1.5 text-right text-[13px] font-semibold text-brand-800 hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white text-brand-800"><Smartphone size={18} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 break-words">{config.label}</span>
      <ChevronDown aria-hidden="true" size={16} className={expanded ? 'shrink-0 rotate-180' : 'shrink-0'} />
    </button>
    <div id="footer-ios-instructions" hidden={!expanded} className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 text-[13px] leading-6 text-slate-700">
      {expanded && <>
      <div className="flex items-center gap-2 font-semibold text-slate-900">
        <img src="/pwa/icon-180.png" width={36} height={36} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded-lg" />
        <span>ایرانی یراق روی صفحهٔ اصلی</span>
      </div>
      <ol className="list-decimal space-y-1 ps-5">
        <li>سایت را در Safari باز کنید و گزینهٔ اشتراک‌گذاری (<span dir="ltr">Share</span>) را بزنید. در برخی نسخه‌ها ابتدا منوی صفحه را باز کنید.</li>
        <li>گزینهٔ افزودن به صفحهٔ اصلی (<span dir="ltr">Add to Home Screen</span>) را انتخاب کنید. اگر نیست، بخش <span dir="ltr">Edit Actions</span> را بررسی کنید.</li>
        <li>اگر گزینهٔ <span dir="ltr">Open as Web App</span> وجود دارد، آن را روشن کنید و <span dir="ltr">Add</span> را بزنید.</li>
      </ol>
      <p>برای مشاهدهٔ قیمت و موجودی و ثبت خرید، اتصال اینترنت لازم است.</p>
      </>}
    </div>
  </section>
}
