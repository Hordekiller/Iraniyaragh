import { useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpLeft, BookOpen, CircleHelp, DoorOpen, FileText, Handshake, Headset, Info, LayoutGrid, MapPin, PackageCheck, Play, RotateCcw, Search, ShieldCheck, ShoppingBag, Smartphone, Store, Truck, UserRound } from 'lucide-react'
import type { FooterRoute, FooterAppProvider } from '@iranyaragh/contracts'
import { useFooterSettings } from '../../lib/footer-settings-context'
import { useHasBlog } from '../../lib/blog-nav-context'
import { ROUTES } from '../../lib/routes'
import { FooterIosInstall } from './FooterIosInstall'

const icons = { about: Info, contact: Headset, categories: LayoutGrid, search: Search, cart: ShoppingBag,
  account: UserRound, blog: BookOpen, help: CircleHelp, privacy: ShieldCheck, terms: FileText, orders: PackageCheck, customDoors: DoorOpen, trade: Handshake, shipping: Truck, returns: RotateCcw } satisfies Record<FooterRoute, typeof Info>
const linkClass = 'flex min-h-11 items-center gap-2 rounded-lg border px-2 py-1.5 text-slate-700 hover:bg-brand-50 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800'
const iconClass = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-800'
const destinations: Record<FooterRoute, string> = {
  about: ROUTES.about, contact: ROUTES.contact, categories: ROUTES.categories, search: ROUTES.search,
  cart: ROUTES.cart, account: ROUTES.account, blog: ROUTES.blog, help: ROUTES.help,
  privacy: ROUTES.privacy, terms: ROUTES.terms, orders: ROUTES.orders, customDoors: ROUTES.customDoors,
  trade: ROUTES.trade, shipping: ROUTES.helpTopic('checkout'), returns: ROUTES.helpTopic('returns-support'),
}
export function FooterQuickLinks() {
  const config = useFooterSettings()
  const hasBlog = useHasBlog()
  return <nav aria-label="دسترسی‌های فروشگاه" className="border-t border-slate-100 pt-5 lg:col-span-6 lg:border-t-0 lg:pt-0">
    <h2 className="sr-only">دسترسی سریع</h2>
    <div className="grid gap-5 lg:grid-cols-3 lg:gap-4">
      {config.groups.map(group => {
        const links = config.quickLinks.filter(item => item.group === group.id && item.enabled && (item.route !== 'blog' || hasBlog))
        if (!links.length) return null
        return <section key={group.id} aria-labelledby={`footer-${group.id}`}>
          <h3 id={`footer-${group.id}`} className="font-extrabold text-[14px] text-slate-900">{group.label}</h3>
          <ul className="mt-3 grid grid-cols-2 gap-2 text-[13px] lg:grid-cols-1">
            {links.map(item => {
              const Icon = icons[item.route]
              return <li key={item.route}><Link to={destinations[item.route]} className={`${linkClass} border-slate-100 bg-slate-50`}><span className={iconClass}><Icon size={16} aria-hidden="true" /></span><span className="min-w-0 break-words leading-5">{item.label}</span></Link></li>
            })}
          </ul>
        </section>
      })}
    </div>
  </nav>
}

function isAndroidBrowser(userAgent: string): boolean {
  return /(?:^|[\s;(])Android(?:[\s;)]|$)/i.test(userAgent)
}
const subscribe = () => () => undefined
const readAndroid = () => isAndroidBrowser(navigator.userAgent)
const serverAndroid = () => false
const appIcons = { myket: Smartphone, googlePlay: Play, cafeBazaar: Store } satisfies Record<FooterAppProvider, typeof Info>
export function FooterExtras() {
  const { directions, androidApps, iosInstall } = useFooterSettings()
  // Never sniff on the server: initial server and hydration output are identical.
  const android = useSyncExternalStore(subscribe, readAndroid, serverAndroid)
  const visibleApps = android ? androidApps.filter(item => item.enabled) : []
  return <>
  {(directions.enabled || visibleApps.length > 0) && <div className="mt-4 space-y-2">
    {directions.enabled && <a href={directions.url} target="_blank" rel="noopener noreferrer" className={`${linkClass} border-slate-200 bg-white`}><span className={iconClass}><MapPin size={17} aria-hidden="true" /></span><span className="min-w-0 flex-1 break-words text-[13px] font-semibold">{directions.label}</span><ArrowUpLeft size={15} className="shrink-0 text-brand-800" aria-hidden="true" /><span className="sr-only"> (باز شدن در پنجرهٔ جدید)</span></a>}
    {visibleApps.length > 0 && <section aria-label="دریافت برنامه اندروید" className="space-y-2">
      <h3 className="pt-1 text-[13px] font-extrabold text-slate-900">دریافت برنامه اندروید</h3>
      {visibleApps.map(item => {
        const Icon = appIcons[item.provider]
        return <a key={item.provider} href={item.url} target="_blank" rel="noopener noreferrer" className={`${linkClass} border-brand-100 bg-brand-50`}><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white text-brand-800"><Icon size={18} aria-hidden="true" /></span><span className="min-w-0 flex-1 break-words text-[13px] font-semibold text-brand-800">{item.label}</span><ArrowUpLeft size={15} className="shrink-0 text-brand-800" aria-hidden="true" /><span className="sr-only"> (باز شدن در پنجرهٔ جدید)</span></a>
      })}
    </section>}
  </div>}
  {iosInstall.enabled && <FooterIosInstall config={iosInstall} />}
  </>
}
