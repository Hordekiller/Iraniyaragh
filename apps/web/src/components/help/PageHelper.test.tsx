import { act, fireEvent, render, screen } from '@testing-library/react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../state/auth-context'
import { CartContext, type CartContextValue } from '../../state/cart-context'
import { setHelperCompact, setHelperEnabled, setHelperOpen, startTour, stopTour } from '../../lib/help-tour-state'
import { isPrivateJourneyPath } from '../../lib/private-journey-path'
import { guideForPath, LOGIN_GUIDES, PAGE_GUIDES } from '../../lib/help-pages'
import { ROUTES, ROUTE_PATHS } from '../../lib/routes'
import { HelpHint } from './HelpHint'
import { PageHelper } from './PageHelper'

const auth = (phase: string) => ({ state: { phase } }) as unknown as AuthContextValue
const cart = (quantity: number) => ({ state: { cart: { lines: quantity ? [{ quantity }] : [] } } }) as unknown as CartContextValue

function Where() { return <output data-testid="where">{useLocation().pathname}</output> }

function mount(path: string, phase = 'anonymous', quantity = 0) {
  return render(<AuthContext.Provider value={auth(phase)}><CartContext.Provider value={cart(quantity)}><MemoryRouter initialEntries={[path]}><PageHelper /><Where /></MemoryRouter></CartContext.Provider></AuthContext.Provider>)
}

function visible(attr: string, value: string, tag = 'button') {
  const el = document.createElement(tag)
  el.setAttribute(attr, value)
  el.getBoundingClientRect = () => ({ top: 100, left: 50, width: 40, height: 40, right: 90, bottom: 140, x: 50, y: 100, toJSON: () => ({}) })
  el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList
  document.body.append(el)
  return el
}

beforeEach(() => { setHelperEnabled(true); window.sessionStorage.clear(); Element.prototype.scrollIntoView = vi.fn(); act(() => { setHelperOpen(false); setHelperCompact(false) }) })
afterEach(() => { act(() => { setHelperEnabled(null); setHelperOpen(false); setHelperCompact(false); stopTour() }); document.body.innerHTML = '' })

describe('PageHelper', () => {
  it('offers a floating button on every page and opens the panel for the current page', () => {
    mount('/cart')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    expect(screen.getByRole('region', { name: 'راهنمای این صفحه' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'سبد خرید' })).toBeInTheDocument()
    expect(screen.getByText(/سبد شما خالی است/)).toBeInTheDocument()
  })

  it('shows the purchase stage and highlights the real button when it is on screen', async () => {
    visible('data-help', 'add-to-cart')
    mount('/products/door-handle')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· انتخاب یا اصلاح تعداد/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/افزودن به سبد خرید/)).toBeInTheDocument()
    expect(await screen.findByTestId('helper-spotlight')).toBeInTheDocument()
    expect(screen.getByText('صفحهٔ کالا', { selector: 'li' })).toHaveAttribute('aria-current', 'step')
  })

  it('tells the truth when a button is not shown instead of pretending', () => {
    mount('/products/door-handle')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· انتخاب یا اصلاح تعداد/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/اگر به جای این دکمه کنترل تعداد/)).toBeInTheDocument()
    expect(screen.queryByTestId('helper-spotlight')).toBeNull()
  })

  it('points guests to the cart login control before checkout', async () => {
    visible('data-help', 'cart-continue')
    mount('/cart', 'anonymous', 1)
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    for (let index = 1; index < guideForPath('/cart').items.length; index++) {
      fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    }
    expect(await screen.findByText(/از دکمهٔ ورود در خود سبد/)).toBeVisible()
    expect(screen.queryByText(/به مرحلهٔ نشانی و ارسال/)).toBeNull()
  })

  it('explains the next stage without navigating around the cart’s real Continue control', async () => {
    const nativeContinue = visible('data-help', 'cart-continue', 'a')
    nativeContinue.setAttribute('href', '/checkout')
    const nativeClick = vi.fn()
    nativeContinue.addEventListener('click', nativeClick)
    mount('/cart', 'authenticated', 2)
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    for (const step of ['تعداد هر کالا', 'برداشتن کالا از سبد', 'بررسی جمع فعلی', 'کد تخفیف', 'ادامهٔ خرید']) {
      fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
      expect(screen.getByText(new RegExp(`· ${step}`))).toBeInTheDocument()
    }
    expect(screen.getByText(/به مرحلهٔ نشانی و ارسال می‌برد/)).toBeInTheDocument()
    expect(await screen.findByTestId('helper-spotlight')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /مرحلهٔ بعد: نشانی و ارسال/ })).toBeNull()
    // A formerly enabled Continue control can turn off after the spotlight’s
    // last measured rectangle. The helper must never offer its own route.
    nativeContinue.setAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'متوجه شدم' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/cart')
    expect(nativeClick).not.toHaveBeenCalled()
  })

  it('guides the sign-in dialog while it is open and reads guest-only wording', async () => {
    visible('id', 'login-mobile', 'input').id = 'login-mobile'
    mount('/cart', 'anonymous', 1)
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    expect(await screen.findByRole('heading', { name: 'ورود با موبایل' })).toBeInTheDocument()
  })

  it('keeps profile orders highlighted if the panel overlaps during a dock change', () => {
    vi.useFakeTimers()
    try {
      const profile = visible('id', 'account-mobile', 'input')
      const orders = visible('data-help', 'account-orders', 'a')
      orders.setAttribute('href', '/orders')
      const otherOverlay = document.createElement('div')
      document.body.append(otherOverlay)
      let blockedByOther = false
      let ordersTop = 430
      profile.getBoundingClientRect = () => new DOMRect(50, 500, 80, 44)
      orders.getBoundingClientRect = () => new DOMRect(50, ordersTop, 80, 44)
      vi.stubGlobal('innerHeight', 640)
      vi.stubGlobal('innerWidth', 390)
      const hitStack = (_x: number, y: number) => {
        if (y > 500) return [profile]
        if (blockedByOther) return [otherOverlay, orders]
        const helper = screen.queryByRole('region', { name: 'راهنمای این صفحه' })
        return y < 320 && helper && !helper.classList.contains('lg:!bottom-4') ? [helper, orders] : [orders]
      }
      const getPoint = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
      const getPoints = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint')
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: (x: number, y: number) => hitStack(x, y)[0] })
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hitStack })
      try {
        mount('/account', 'authenticated')
        fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
        expect(screen.getByTestId('helper-spotlight')).toHaveStyle({ top: '494px' })
        fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
        expect(screen.getByText(/· مشاهده سفارش‌ها/)).toBeInTheDocument()
        expect(screen.getByTestId('helper-spotlight')).toHaveStyle({ top: '424px' })
        // Layout moves the same link across the midpoint while the panel is
        // still docked above it. A self-hit must not make the target disappear.
        ordersTop = 260
        act(() => { vi.advanceTimersByTime(300) })
        expect(screen.getByTestId('helper-spotlight')).toHaveStyle({ top: '254px' })

        blockedByOther = true
        act(() => { vi.advanceTimersByTime(300) })
        expect(screen.queryByTestId('helper-spotlight')).toBeNull()
      } finally {
        if (getPoint) Object.defineProperty(document, 'elementFromPoint', getPoint)
        else Reflect.deleteProperty(document, 'elementFromPoint')
        if (getPoints) Object.defineProperty(document, 'elementsFromPoint', getPoints)
        else Reflect.deleteProperty(document, 'elementsFromPoint')
      }
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('scrolls to profile orders only once per step even when another layer briefly hides the target', () => {
    vi.useFakeTimers()
    const point = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
    try {
      const orders = visible('data-help', 'account-orders', 'a')
      orders.setAttribute('href', '/orders')
      const otherOverlay = document.createElement('div')
      let covered = false
      orders.getBoundingClientRect = () => new DOMRect(50, window.innerHeight - 65, 80, 40)
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => covered ? otherOverlay : orders })
      mount('/account', 'authenticated')
      fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
      fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
      covered = true
      act(() => { vi.advanceTimersByTime(300) })
      expect(screen.queryByTestId('helper-spotlight')).toBeNull()
      covered = false
      act(() => { vi.advanceTimersByTime(300) })
      expect(screen.getByTestId('helper-spotlight')).toBeInTheDocument()
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)

      fireEvent.click(screen.getByRole('button', { name: 'قبلی' }))
      fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2)
    } finally {
      if (point) Object.defineProperty(document, 'elementFromPoint', point)
      else Reflect.deleteProperty(document, 'elementFromPoint')
      vi.useRealTimers()
    }
  })

  it.each([
    ['/orders', 'data-help', 'orders-list', /روی هر سفارش بزنید/],
    ['/cart', 'data-help', 'cart-items', /نام، کد و مدل هر ردیف/],
    ['/compare', 'aria-label', 'جدول مقایسه محصولات', /مشخصات ردیف‌های یکسان/],
  ] as const)('keeps help controls usable on %s when a large target fills the viewport', (path, attribute, target, instructions) => {
    vi.stubGlobal('innerWidth', 390)
    vi.stubGlobal('innerHeight', 640)
    try {
      const list = visible(attribute, target, 'div')
      list.getBoundingClientRect = () => new DOMRect(16, -20, 358, 680)
      mount(path, 'authenticated', 2)
      fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
      if (path === '/compare') fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
      expect(screen.getByText(instructions)).toBeVisible()
      expect.soft(screen.queryByTestId('helper-spotlight')).toBeNull()
      expect.soft(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
      const panel = screen.getByRole('region', { name: 'راهنمای این صفحه' })
      expect(panel.style.maxHeight).toBe('min(70dvh, calc(100dvh - var(--mobile-nav-height, 0px) - 2rem))')
      fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
      expect(screen.queryByText(instructions)).toBeNull()
      fireEvent.keyDown(screen.getByRole('button', { name: 'بستن راهنما' }), { key: 'Escape' })
      expect(screen.getByRole('button', { name: 'راهنمای این صفحه' })).toHaveFocus()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stays closed state across a re-render and can be dismissed', () => {
    mount('/')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'بستن راهنما' }))
    expect(screen.queryByRole('region', { name: 'راهنمای این صفحه' })).toBeNull()
    expect(screen.getByRole('button', { name: 'راهنمای این صفحه' })).toBeInTheDocument()
  })
})

describe('contextual help', () => {
  it.each([
    ['/compare', 'compare'], ['/blog/', 'blog'], ['/blog/a', 'blog-post'],
    ['/product/one', 'product'], ['/account/invoices/x', 'invoice-detail'],
    ['/account/custom-doors/x', 'my-doors'], ['/unsupported/path', 'generic'],
  ])('classifies %s as %s', (path, id) => {
    expect(guideForPath(path).id).toBe(id)
  })

  it('walks an authenticated visitor from list creation to review without mutating data', async () => {
    const create = visible('data-help', 'project-create')
    const name = visible('data-help', 'project-create-name', 'input')
    const review = visible('data-help', 'project-review')
    const clickCreate = vi.fn(), clickReview = vi.fn()
    create.addEventListener('click', clickCreate)
    review.addEventListener('click', clickReview)
    mount('/account/projects', 'authenticated')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    expect(screen.getByText(/· ساخت لیست خالی/)).toBeVisible()
    expect(await screen.findByTestId('helper-spotlight')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· انتخاب نام لیست/)).toBeVisible()
    expect(name).toHaveValue('')
    for (let index = 0; index < 8; index++) fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· بررسی برای خرید مجدد/)).toBeVisible()
    expect(clickCreate).not.toHaveBeenCalled()
    expect(clickReview).not.toHaveBeenCalled()
  })

  it('does not expose a checkout shortcut when the real cart link is disabled', () => {
    const link = visible('data-help', 'cart-continue', 'a')
    link.setAttribute('href', '/checkout')
    link.setAttribute('aria-disabled', 'true')
    mount('/cart', 'authenticated', 2)
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    for (let index = 0; index < 5; index++) fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· ادامهٔ خرید/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /مرحلهٔ بعد: نشانی و ارسال/ })).toBeNull()
  })

  it('only marks the current stage on a direct link and restores focus on Escape', () => {
    mount('/payment/order/result')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    const active = screen.getAllByRole('listitem').filter(el => el.hasAttribute('aria-current'))
    expect(active).toHaveLength(1)
    expect(active[0]).toHaveTextContent('پرداخت')
    const close = screen.getByRole('button', { name: 'بستن راهنما' })
    expect(close).toHaveFocus()
    fireEvent.keyDown(close, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'راهنمای این صفحه' })).toHaveFocus()
  })

  it('defaults to this page, then offers optional task navigation', () => {
    mount('/blog/example')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    expect(screen.getByRole('heading', { name: 'خواندن مقاله' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'مقایسهٔ کالاها' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای کارهای دیگر' }))
    fireEvent.click(screen.getByRole('link', { name: 'مقایسهٔ کالاها' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/compare')
    expect(screen.getByRole('heading', { name: 'مقایسهٔ کالاها' })).toBeVisible()
  })

  it('never spotlights a disabled action', () => {
    visible('data-help', 'add-to-cart').setAttribute('disabled', '')
    mount('/products/door-handle')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByText(/· افزودن به سبد خرید/)).toBeInTheDocument()
    expect(screen.queryByTestId('helper-spotlight')).toBeNull()
  })
})

describe('admin switch', () => {
  it.each<boolean | null>([false, null])('shows nothing interactive when the switch is %s (off / unknown fails closed)', (value) => {
    act(() => setHelperEnabled(value))
    render(<AuthContext.Provider value={auth('anonymous')}><CartContext.Provider value={cart(0)}><MemoryRouter initialEntries={['/cart']}><PageHelper /><HelpHint target="door-height" label="ارتفاع" /></MemoryRouter></CartContext.Provider></AuthContext.Provider>)
    expect(screen.queryByRole('button', { name: 'راهنمای این صفحه' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'راهنما: ارتفاع' })).toBeNull()
  })

  it('hides a panel that is already open and any running tour as soon as the switch turns off', () => {
    mount('/cart')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    expect(screen.getByRole('region', { name: 'راهنمای این صفحه' })).toBeInTheDocument()
    act(() => setHelperEnabled(false))
    expect(screen.queryByRole('region', { name: 'راهنمای این صفحه' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'راهنمای این صفحه' })).toBeNull()
    act(() => startTour('login'))
    expect(screen.queryByRole('region', { name: 'راهنمای تعاملی' })).toBeNull()
  })
})

describe('quiet access', () => {
  it('shrinks to a slim bar that still moves through the page and can be enlarged again', () => {
    mount('/products/door-handle')
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'کوچک کردن راهنما' }))
    expect(screen.getByTestId('helper-compact')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'صفحهٔ کالا' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByTestId('helper-compact')).toHaveTextContent('انتخاب یا اصلاح تعداد')
    fireEvent.click(screen.getByRole('button', { name: 'بعدی' }))
    expect(screen.getByTestId('helper-compact')).toHaveTextContent('افزودن به سبد خرید')
    fireEvent.click(screen.getByRole('button', { name: 'بزرگ کردن راهنما' }))
    expect(screen.getByRole('heading', { name: 'صفحهٔ کالا' })).toBeInTheDocument()
  })

  it('lets a field hint replace the task menu, compact view or an active tour', () => {
    render(<AuthContext.Provider value={auth('anonymous')}><CartContext.Provider value={cart(0)}><MemoryRouter initialEntries={['/custom-doors']}><PageHelper /><HelpHint target="door-height" label="ارتفاع" /></MemoryRouter></CartContext.Provider></AuthContext.Provider>)
    const hint = screen.getByRole('button', { name: 'راهنما: ارتفاع' })
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای این صفحه' }))
    fireEvent.click(screen.getByRole('button', { name: 'راهنمای کارهای دیگر' }))
    fireEvent.click(hint)
    expect(screen.getByText(/· ارتفاع/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'کوچک کردن راهنما' }))
    fireEvent.click(hint)
    expect(screen.getByText(/· ارتفاع/)).toBeVisible()
    act(() => startTour('custom-door'))
    fireEvent.click(hint)
    expect(screen.getByText(/· ارتفاع/)).toBeVisible()
  })

  it('opens on the exact field when its "?" hint is pressed, even from the closed state', () => {
    render(<AuthContext.Provider value={auth('anonymous')}><CartContext.Provider value={cart(0)}><MemoryRouter initialEntries={['/custom-doors']}><PageHelper /><HelpHint target="door-height" label="ارتفاع" /></MemoryRouter></CartContext.Provider></AuthContext.Provider>)
    expect(screen.queryByRole('region', { name: 'راهنمای این صفحه' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'راهنما: ارتفاع' }))
    expect(screen.getByRole('region', { name: 'راهنمای این صفحه' })).toHaveTextContent('ارتفاع (سانتی‌متر)')
  })
})

describe('page guide coverage', () => {
  it('gives every storefront route its own guide', () => {
    const concrete = (path: string) => path.replace(':slug', 'x').replace(':id', 'x')
    for (const path of Object.values(ROUTE_PATHS)) expect(guideForPath(concrete(path)).id, path).not.toBe('generic')
    expect(guideForPath(ROUTES.paymentResult('x')).id).toBe('payment')
  })

  it('covers actual Next pages and the private catch-all whitelist', () => {
    const pages = (directory: string, segments: string[] = []): string[] =>
      readdirSync(directory).flatMap(name => {
        if (name.startsWith('.') || name.startsWith('_')) return []
        const full = join(directory, name)
        if (statSync(full).isDirectory()) {
          if (name === '[...path]') return [] // Tested against the actual whitelist below.
          const segment = name.startsWith('[') ? 'fixture' : name
          return pages(full, [...segments, segment])
        }
        return name === 'page.tsx' ? ['/' + segments.join('/')] : []
      })
    const concrete = (path: string) => path.replace(/:[^/]+/gu, 'fixture')
    const privatePaths = Object.values(ROUTE_PATHS).map(concrete)
      .filter(path => isPrivateJourneyPath(path.split('/').slice(1)))
    expect(privatePaths).toHaveLength(21)
    const actualPaths = pages(join(__dirname, '..', '..', 'app'))
    expect(actualPaths).toHaveLength(18)
    expect(actualPaths).toContain('/compare')
    expect(actualPaths).toContain('/blog/fixture')
    for (const path of new Set([...actualPaths, ...privatePaths])) {
      const guide = guideForPath(path)
      expect(guide.id, path).not.toBe('generic')
      expect(guide.items.length, path).toBeGreaterThan(0)
    }
    for (const path of ['/health', '/api/v1/example', '/account/unknown', '/not-a-page']) {
      expect(guideForPath(path).items, path).toHaveLength(0)
    }
  })

  it('only points at hooks that exist in the storefront source', () => {
    const files: string[] = []
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const full = join(dir, name); if (statSync(full).isDirectory()) walk(full); else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) files.push(full) } }
    walk(join(__dirname, '..', '..'))
    const source = files.map(file => readFileSync(file, 'utf8')).join('\n')
    const guides = [...PAGE_GUIDES, LOGIN_GUIDES.mobile, LOGIN_GUIDES.code]
    let checked = 0
    for (const guide of guides) for (const item of guide.items) {
      for (const match of item.target?.matchAll(/data-help="([^"]+)"/g) ?? []) {
        checked++
        const dynamic = ['door-width', 'door-height', 'door-quantity'].includes(match[1])
        expect(dynamic ? source.includes('data-help={`door-${key}`}') : source.includes(`data-help="${match[1]}"`), match[1]).toBe(true)
      }
      for (const id of item.target?.matchAll(/#([\w-]+)/g) ?? []) expect(new RegExp(`id=["']${id[1]}["']`).test(source), id[1]).toBe(true)
    }
    expect(checked).toBeGreaterThan(25)
  })
})
