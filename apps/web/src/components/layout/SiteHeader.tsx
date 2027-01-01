import { useCallback, useState } from 'react'
import { ComparisonLink } from '../product/CompareProducts'
import { SmartSearch } from '../search/SmartSearch'
import { MobileSearch } from '../search/MobileSearch'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, Menu, Phone, Search, ShoppingBag } from 'lucide-react'
import { useCart } from '../../state/cart-context'
import { toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { useHasBlog } from '../../lib/blog-nav-context'
import { NotificationBell } from '../notifications/NotificationBell'
import { AccountMenu } from '../auth/AccountMenu'
import { HAS_SITE_PHONE, SITE_PHONE } from '../../lib/site-config'
import { StoreBrandLogo } from '../brand/StoreBrandLogo'
import { SiteNavigationDrawer } from './SiteNavigationDrawer'
import { useShopNavigation } from '../../lib/shop-navigation'
import { useStorefrontIdentity } from '../../lib/footer-settings-context'

type SiteHeaderProps = {
  searchQuery: string
  onSearchChange: (value: string) => void
  showSearch: boolean
  onToggleSearch: () => void
  onOpenLogin: () => void
}

export function SiteHeader({ searchQuery, onSearchChange, showSearch, onToggleSearch, onOpenLogin }: SiteHeaderProps) {
  const { footerTagline } = useStorefrontIdentity()
  const hasBlog = useHasBlog()
  const shopMode = useShopNavigation()
  const location = useLocation()
  const locationIdentity = `${location.pathname}${location.search}${location.hash}`
  const [menu, setMenu] = useState({ locationKey: locationIdentity, open: false })
  if (menu.locationKey !== locationIdentity) setMenu({ locationKey: locationIdentity, open: false })
  const menuOpen = menu.locationKey === locationIdentity && menu.open
  const closeMenu = useCallback(() => setMenu(current => ({ ...current, open: false })), [])
  const openMenu = () => setMenu({ locationKey: locationIdentity, open: true })
  const { state } = useCart()
  const itemCount = state.cart.lines.reduce((sum, line) => sum + line.quantity, 0)

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-xl border-b border-slate-100">
      <div className="max-w-[1280px] mx-auto px-4 lg:px-6">
        <div className="flex items-center gap-2 sm:gap-4 lg:gap-6 h-[72px] lg:h-[88px]">
          <button type="button" onClick={openMenu} aria-label="باز کردن منوی فروشگاه" aria-expanded={menuOpen} aria-controls="store-navigation" aria-haspopup="dialog" className="group flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-brand-100 bg-brand-50 text-slate-900 transition-colors hover:border-brand-200 hover:text-brand-800 lg:border-slate-200 lg:bg-white lg:text-slate-800">
            <Menu size={22} strokeWidth={1.8} aria-hidden="true" />
          </button>
          {/* Logo */}
          <Link to={ROUTES.home} aria-label="ایرانی یراق؛ صفحهٔ اصلی" className="flex min-w-0 items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800">
            <StoreBrandLogo />
          </Link>

          {/* Search - Desktop */}
          <div className="hidden min-w-0 lg:flex items-center flex-1 max-w-[480px] mr-auto">
            <SmartSearch inputId="site-search-desktop" value={searchQuery} onChange={onSearchChange} />
          </div>

          {/* Actions */}
          <div className="flex shrink-0 items-center gap-2 mr-auto lg:mr-0">
            <button onClick={onToggleSearch} aria-label="جستجو" aria-expanded={showSearch} aria-controls="mobile-header-search" className="lg:hidden w-11 h-11 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center"><Search size={18} aria-hidden="true" /></button>
            {HAS_SITE_PHONE && (
              <a href={`tel:${SITE_PHONE}`} className="hidden h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-brand-200 bg-brand-50 px-4 text-[13px] font-bold text-brand-800 transition-colors hover:border-brand-300 hover:bg-brand-100 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 lg:inline-flex">
                <Phone size={16} className="shrink-0" aria-hidden="true" /> <span>تماس با فروشگاه</span>
              </a>
            )}
            <Link
              to={ROUTES.cart}
              data-help="cart-link"
              aria-label={`سبد خرید، ${toPersianDigits(itemCount)} کالا`}
              className="relative w-11 h-11 rounded-full border border-brand-700 bg-white text-brand-700 flex items-center justify-center hover:bg-brand-50 lg:border-slate-200 lg:bg-slate-50 lg:text-slate-600 lg:hover:bg-white lg:hover:border-brand-700/30 lg:hover:text-brand-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
            >
              <ShoppingBag size={18} aria-hidden="true" />
              {itemCount > 0 && (
                <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-700 text-white text-[10px] font-black flex items-center justify-center">
                  {toPersianDigits(itemCount)}
                </span>
              )}
            </Link>
            <NotificationBell />
            <div className="site-header-account"><AccountMenu onOpenLogin={onOpenLogin} /></div>
          </div>
        </div>

        <nav aria-label="ناوبری اصلی" className="hidden lg:flex min-h-12 items-center gap-7 border-t border-slate-100 text-[13px] font-medium text-slate-600">
          <button type="button" onClick={openMenu} aria-expanded={menuOpen} aria-controls="store-navigation" aria-haspopup="dialog" className="flex min-h-12 items-center gap-2 border-l border-slate-200 pl-6 font-bold text-brand-800 transition-colors hover:text-brand-950"><Menu size={18} aria-hidden="true" /> دسته‌بندی کالاها <ChevronDown size={14} aria-hidden="true" /></button>
          {(shopMode ? [{ to: ROUTES.shop, label: 'فروشگاه' }, { to: ROUTES.categories, label: 'دسته‌بندی‌ها' }, { to: ROUTES.cart, label: 'سبد خرید' }, { to: ROUTES.wishlist, label: 'علاقه‌مندی‌ها' }, { to: ROUTES.account, label: 'حساب کاربری' }] : [{ to: ROUTES.home, label: 'خانه' }, { to: ROUTES.shop, label: 'فروشگاه' }, { to: ROUTES.customDoors, label: 'درب سفارشی' }, { to: ROUTES.help, label: 'پشتیبانی' }, { to: ROUTES.account, label: 'حساب کاربری' }, ...(hasBlog ? [{ to: ROUTES.blog, label: 'مقالات و راهنماها' }] : [])]).map(item => <NavLink key={item.to} to={item.to} end={item.to !== ROUTES.blog} className={({ isActive }) => `inline-flex min-h-12 items-center border-b-2 transition-colors hover:text-brand-800 ${isActive ? 'border-brand-700 font-bold text-brand-800' : 'border-transparent'}`}>{item.label}</NavLink>)}
          <span className="mr-auto min-w-0 truncate text-[11px] text-slate-500">{footerTagline}</span>
        </nav>

        {showSearch && <MobileSearch value={searchQuery} onChange={onSearchChange} onClose={onToggleSearch} />}
      </div>
      {!showSearch && !menuOpen && <ComparisonLink />}
      {menuOpen && <SiteNavigationDrawer onClose={closeMenu} />}
    </header>
  )
}
