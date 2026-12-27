import { useState, type ReactNode } from 'react'
import { Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { DoorOrderFloatingLink } from '../custom-doors/DoorOrderFloatingLink'
import { TopBar } from './TopBar'
import { SiteHeader } from './SiteHeader'
import { MobileBottomNav } from './MobileBottomNav'
import { SiteFooter } from './SiteFooter'
import { GuidedTour } from '../help/GuidedTour'
import { PageHelper } from '../help/PageHelper'
import { ContactLauncher } from '../contact/ContactLauncher'
import { SupportChatPanel } from '../contact/SupportChatPanel'
import { LoginDialog } from '../auth/LoginDialog'
import { SECTION_IDS } from '../../lib/site-config'
import { useRouteMetadata } from '../../lib/use-route-metadata'
import { useHelperSwitchSync } from '../../lib/use-helper-enabled'
import { useAuth } from '../../state/auth-context'
import { useShopNavigation } from '../../lib/shop-navigation'
import { Link } from 'react-router-dom'
import { ROUTES } from '../../lib/routes'

/**
 * Shared storefront shell. Owns the login dialog and header search state, and
 * renders the routed page content via <Outlet/>. Auth/Cart/Catalog providers
 * wrap this layout in App.
 */
export function AppLayout({ children, serverMetadata = false, consentNotice }: { children?: ReactNode; serverMetadata?: boolean; consentNotice?: ReactNode } = {}) {
  const auth = useAuth()
  const shopMode = useShopNavigation()
  const [searchQuery, setSearchQuery] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const supportPreview = !shopMode && process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_SUPPORT_CHAT_PREVIEW === 'true'
  useRouteMetadata(location.pathname, serverMetadata)
  useHelperSwitchSync()
  const urlQuery = searchParams.get('q') ?? ''

  const [resolvedUrlQuery, setResolvedUrlQuery] = useState(urlQuery)
  if (resolvedUrlQuery !== urlQuery) {
    setResolvedUrlQuery(urlQuery)
    setSearchQuery(urlQuery)
  }

  const loginOpen =
    auth.state.phase === 'mobile' ||
    auth.state.phase === 'code' ||
    auth.state.phase === 'session-expired'
  // Help must wait through the modal's exit animation, too.
  const [loginPresent, setLoginPresent] = useState(loginOpen)
  if (loginOpen && !loginPresent) setLoginPresent(true)
  const suspendHelp = loginOpen || loginPresent

  return (
    <>
      <a
        href={`#${SECTION_IDS.mainContent}`}
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:right-3 focus:z-[100] focus:rounded-full focus:bg-slate-900 focus:px-5 focus:py-2.5 focus:text-white focus:font-bold"
      >
        پرش به محتوای اصلی
      </a>
      {consentNotice}
      <TopBar />
      {shopMode && <div className="border-b border-brand-100 bg-brand-50 px-4 py-1 text-left text-xs"><Link to={ROUTES.home} className="inline-flex min-h-9 items-center font-bold text-brand-900 underline-offset-4 hover:underline">بازگشت به سایت اصلی</Link></div>}
      <SiteHeader
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        showSearch={showSearch}
        onToggleSearch={() => setShowSearch((s) => !s)}
        onOpenLogin={auth.open}
      />
      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {routeAnnouncement(location.pathname)}
      </div>
      <main id={SECTION_IDS.mainContent} tabIndex={-1}>
        {children ?? <Outlet />}
      </main>
      <SiteFooter />

      <MobileBottomNav
        onOpenSearch={() => setShowSearch(true)}
        onOpenLogin={auth.open}
      />
      {!shopMode && <DoorOrderFloatingLink />}
      <LoginDialog open={loginOpen} onClose={auth.close} onExitComplete={() => setLoginPresent(false)} />
      {!shopMode && <GuidedTour suspended={suspendHelp} />}
      <PageHelper suspended={suspendHelp} />
      <ContactLauncher key={supportPreview ? 'support-preview' : location.pathname} supportPreview={supportPreview} allowLiveSupport supportPanel={<SupportChatPanel />} />
    </>
  )
}

function routeAnnouncement(pathname: string): string {
  if (pathname === '/') return 'صفحه خانه'
  if (pathname === '/shop') return 'صفحه فروشگاه'
  if (pathname === ROUTES.about) return 'دربارهٔ فروشگاه'
  if (pathname === ROUTES.contact) return 'تماس و پشتیبانی'
  if (pathname === '/categories') return 'صفحه دسته‌بندی کالاها'
  if (pathname === ROUTES.compare) return 'صفحه مقایسه محصولات'
  if (pathname === '/policies/privacy') return 'صفحه حریم خصوصی'
  if (pathname === '/help') return 'مرکز راهنمای مشتری'
  if (pathname.startsWith('/help/')) return 'صفحه راهنما'
  if (pathname === '/policies/terms') return 'صفحه قوانین و شرایط فروش'
  if (pathname === '/account/addresses') return 'صفحه دفتر نشانی‌ها'
  if (pathname === '/account/custom-doors') return 'صفحه سفارش‌های ساخت درب'
  if (pathname.startsWith('/account/custom-doors/')) return 'صفحه جزئیات سفارش ساخت درب'
  if (pathname === '/account/notifications') return 'صفحه اعلان‌ها'
  if (pathname === '/account/security') return 'صفحه امنیت و نشست‌ها'
  if (pathname === '/account') return 'صفحه حساب کاربری'
  if (pathname === '/custom-doors') return 'صفحه سفارش آنلاین درب'
  if (pathname === '/cart') return 'صفحه سبد خرید'
  if (pathname === '/checkout') return 'صفحه تکمیل سفارش'
  if (pathname === '/orders') return 'صفحه سفارش‌های من'
  if (pathname.startsWith('/orders/')) return 'صفحه جزئیات سفارش'
  if (pathname.startsWith('/payment/')) return 'صفحه وضعیت پرداخت'
  if (pathname === '/payment-return') return 'صفحه نتیجه پرداخت'
  if (pathname.startsWith('/products/')) return 'صفحه محصول'
  return 'صفحه جدید'
}
