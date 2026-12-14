import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Home, LayoutGrid, ShoppingBag, User, Heart, DoorOpen, CircleHelp, Store, ClipboardList } from 'lucide-react'
import { ROUTES } from '../../lib/routes'
import { useAuth } from '../../state/auth-context'
import { useShopNavigation } from '../../lib/shop-navigation'

type MobileBottomNavProps = { onOpenSearch: () => void; onOpenLogin: () => void; embedded?: boolean }

export function MobileBottomNav({ onOpenLogin, embedded = false }: MobileBottomNavProps) {
  const { pathname } = useLocation()
  const { state: authState } = useAuth()
  const profileRoute = pathname === ROUTES.account || pathname.startsWith(`${ROUTES.account}/`)
  const ordersRoute = pathname === ROUTES.orders || pathname.startsWith(`${ROUTES.orders}/`)
  const accountDock = !embedded && authState.phase === 'authenticated' && (profileRoute || ordersRoute)
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const node = navRef.current
    if (!node || embedded) return
    const measure = () => {
      const height = Math.ceil(node.getBoundingClientRect().height)
      if (height > 0) document.documentElement.style.setProperty('--mobile-nav-height', `${height}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(node)
    return () => { observer?.disconnect(); document.documentElement.style.removeProperty('--mobile-nav-height') }
  }, [accountDock, embedded, pathname])
  const navigate = useNavigate()
  const shopMode = useShopNavigation()

  // Product pages provide their own persistent purchase controls.
  if (!embedded && (pathname.startsWith('/products/') || pathname.startsWith('/product/'))) {
    // Room for the dock plus the page-helper button above it, so the last content can scroll clear of both.
    return <div aria-hidden="true" data-testid="product-dock-spacer" className="h-[calc(var(--product-dock-height,14rem)+3.75rem)] lg:h-0" />
  }

  const account = { label: 'حساب کاربری', short: 'پروفایل', icon: User, active: pathname === ROUTES.account || pathname.startsWith(`${ROUTES.account}/`), action: () => { if (authState.phase === 'authenticated') void navigate(ROUTES.account); else onOpenLogin() } }
  const items = shopMode ? [
    { label: 'فروشگاه', icon: Store, active: pathname === ROUTES.shop, action: () => { void navigate(ROUTES.shop) } },
    { label: 'دسته‌بندی‌ها', short: 'دسته‌ها', icon: LayoutGrid, active: pathname === ROUTES.categories || pathname.startsWith('/categories/'), action: () => { void navigate(ROUTES.categories) } },
    { label: 'سبد خرید', icon: ShoppingBag, active: pathname === ROUTES.cart || pathname === ROUTES.checkout, action: () => { void navigate(ROUTES.cart) } },
    { label: 'علاقه‌مندی‌ها', short: 'علاقه‌ها', icon: Heart, active: pathname === ROUTES.wishlist, action: () => { void navigate(ROUTES.wishlist) } },
    account,
  ] : [
    { label: 'خانه', icon: Home, active: pathname === ROUTES.home, action: () => { void navigate(ROUTES.home) } },
    { label: 'فروشگاه', icon: Store, active: false, action: () => { void navigate(ROUTES.shop) } },
    { label: 'درب سفارشی', short: 'درب', icon: DoorOpen, active: pathname.startsWith(ROUTES.customDoors), action: () => { void navigate(ROUTES.customDoors) } },
    { label: 'پشتیبانی', icon: CircleHelp, active: pathname.startsWith(ROUTES.help), action: () => { void navigate(ROUTES.help) } },
    account,
  ]

  if (accountDock) {
    const links = [
      { to: ROUTES.home, label: 'خانه', icon: Home, active: false },
      { to: ROUTES.shop, label: 'فروشگاه', icon: Store, active: false },
      { to: ROUTES.orders, label: 'سفارش‌ها', icon: ClipboardList, active: ordersRoute },
      { to: ROUTES.account, label: 'حساب کاربری', icon: User, active: profileRoute },
      { to: ROUTES.help, label: 'راهنما و پشتیبانی', icon: CircleHelp, active: false },
    ]
    return <>
      <nav ref={navRef} aria-label="ناوبری سریع حساب کاربری" dir="rtl" className="pointer-events-none fixed inset-x-0 bottom-0 z-50">
        <div className="mx-auto max-w-[480px] px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:max-w-[640px]">
          <div className="pointer-events-auto grid grid-cols-5 rounded-2xl border border-white/80 bg-white/95 px-1 py-2 shadow-[0_12px_36px_rgba(15,23,42,0.18)] backdrop-blur-xl">
            {links.map(({ to, label, icon: Icon, active }) => (
              <Link key={to} to={to} aria-current={active ? 'page' : undefined}
                className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-1 text-center text-[10px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 lg:text-xs ${active ? 'bg-orange-50 text-[#C2410C]' : 'text-slate-700 hover:bg-orange-50'}`}>
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}
          </div>
        </div>
      </nav>
      <div aria-hidden="true" className="h-[calc(9.75rem+env(safe-area-inset-bottom))]" />
    </>
  }

  return <>
    <nav ref={navRef} aria-label="ناوبری پایین" className={embedded ? 'w-full lg:hidden' : 'pointer-events-none fixed inset-x-0 bottom-0 z-50 lg:hidden'}>
      <div className={embedded ? 'mx-auto w-full max-w-[480px]' : 'mx-auto max-w-[480px] px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]'}>
        <div className={`pointer-events-auto grid grid-cols-5 px-1 py-2 ${embedded ? 'rounded-2xl' : 'rounded-full border border-white/80 bg-white/85 shadow-[0_12px_36px_rgba(15,23,42,0.18)] backdrop-blur-xl'}`}>
          {items.map(item => { const { label, icon: Icon, active, action } = item; const short = 'short' in item ? item.short : undefined; return <button type="button" key={label} onClick={action} aria-label={short && !label.includes(short) ? `${short} (${label})` : label} aria-current={active ? 'page' : undefined}
            className={`flex min-h-12 min-w-11 flex-col items-center justify-center gap-1 rounded-full px-0.5 py-2 text-[10px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 ${active ? 'bg-orange-50 text-[#C2410C]' : 'text-slate-600 hover:bg-orange-50'}`}>
            <Icon size={21} strokeWidth={active ? 2.3 : 1.9} aria-hidden="true" />
            <span>{short ?? label}</span>
          </button> })}
        </div>
      </div>
    </nav>
    {/* Bottom nav plus the 48px page-helper button above it (and its gap). */}
    {!embedded && <div aria-hidden="true" className="h-[calc(9.75rem+env(safe-area-inset-bottom))] lg:h-0" />}
  </>
}
