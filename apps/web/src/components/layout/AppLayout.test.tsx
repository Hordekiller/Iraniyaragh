import { setHelperEnabled, startTour, stopTour } from '../../lib/help-tour-state'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../feedback/Toast'
import { AuthProvider } from '../../state/AuthProvider'
import { CartProvider } from '../../state/CartProvider'
import { commerceStub, signedInStore, testAuthProps } from '../../test/commerce'
import { AppLayout } from './AppLayout'
import { MemorySessionStore } from '../../lib/auth/session-store'
import { CartPage } from '../../views/CartPage'
import { CatalogProvider } from '../../state/CatalogProvider'
import { CatalogFixtureClient } from '../../services/catalog/fixtures'

describe('AppLayout', () => {
  it.each([
    ['/products/fym', true], ['/product/fym', true], ['/shop', true], ['/', true],
    ['/products/fym', false],
  ] as const)('uses the single availability check and correct contact launcher on %s (%s)', async (path, available) => {
    const contacts = '/api/v1/catalog/storefront-contacts'
    const customerChat = '/api/v1/customers/me/support-chat'
    const get = vi.fn(async (url: string) => {
      if (url === contacts) return Response.json({ data: {
        links: [{ id: 'help-phone', channel: 'phone', label: 'شماره پشتیبانی آزمایشی', value: '0000000000' }],
        ...(available && { supportChatAvailable: true }),
      } })
      if (url === '/api/v1/catalog/storefront-helper') return Response.json({ data: { enabled: false } })
      throw new Error('Unexpected request in the storefront test')
    })
    vi.stubGlobal('fetch', get)
    try {
      render(
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <AuthProvider {...testAuthProps(new MemorySessionStore())}>
              <CartProvider api={commerceStub()}>
                <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}>
                  <Routes>
                    <Route element={<AppLayout />}>
                      <Route path="*" element={<span>shop-context-test</span>} />
                    </Route>
                  </Routes>
                </CatalogProvider>
              </CartProvider>
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
      if (path !== '/') expect(screen.getByRole('link', { name: 'بازگشت به سایت اصلی' })).toBeVisible()
      const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
      expect(screen.getAllByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })).toHaveLength(1)
      if (available) {
        expect(trigger.querySelector('img')).toHaveAttribute('src', '/support-chat.webp')
        if (path.startsWith('/product')) expect(trigger.closest('.contact-launcher-product')).not.toBeNull()
        fireEvent.click(trigger)
        fireEvent.click(screen.getByRole('button', { name: 'شروع گفت‌وگو' }))
        expect(screen.getByText('برای گفت‌وگو وارد حساب شوید')).toBeVisible()
        expect(screen.queryByRole('textbox', { name: 'پیام پشتیبانی' })).not.toBeInTheDocument()
      } else {
        expect(trigger.querySelector('img')).toBeNull()
        fireEvent.click(trigger)
        expect(screen.getByRole('link', { name: 'شماره پشتیبانی آزمایشی' })).toHaveAttribute('href', 'tel:0000000000')
        expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).not.toBeInTheDocument()
      }
      expect(get.mock.calls.filter(([url]) => url === contacts)).toHaveLength(1)
      expect(get.mock.calls.some(([url]) => url === customerChat)).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })


  it.each([
    ['/about', 'دربارهٔ فروشگاه'],
    ['/contact', 'تماس و پشتیبانی'],
  ])('announces the public information route %s', (path, announcement) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <AuthProvider {...testAuthProps(new MemorySessionStore())}>
            <CartProvider api={commerceStub()}>
              <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}>
                <AppLayout><span>information-page-content</span></AppLayout>
              </CatalogProvider>
            </CartProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
    expect(screen.getByText('information-page-content')).toBeInTheDocument()
    expect(document.querySelector('[aria-live="polite"][aria-atomic="true"]')).toHaveTextContent(announcement)
  })

  it('renders the shared RTL shell and live cart count', async () => {
    const store = signedInStore()
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider {...testAuthProps(store)}>
            <CartProvider api={commerceStub()}>
              <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}><Routes>
                <Route element={<AppLayout />}>
                  <Route path="/" element={<span>outlet-content</span>} />
                </Route>
              </Routes></CatalogProvider>
            </CartProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    )
    expect(screen.getByText('outlet-content')).toBeInTheDocument()
    expect(
      await screen.findByRole('link', { name: 'سبد خرید، ۲ کالا' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: 'ناوبری پایین' }),
    ).toBeInTheDocument()
    // With no `VITE_SITE_*` configuration the shell must publish no contact
    // details at all: no `tel:` link, no postal code, no address, and no
    // "ارسال رایگان" shipping claim. An unconfigured deployment renders the
    // explicit "not published yet" note instead of a plausible-looking number.
    expect(screen.queryAllByRole('link', { name: 'تماس با فروشگاه' })).toHaveLength(0)
    expect(screen.queryByText(/کد پستی/)).not.toBeInTheDocument()
    expect(screen.getByText('اطلاعات تماس فروشگاه هنوز منتشر نشده است.')).toBeInTheDocument()
    expect(screen.queryByText(/ارسال رایگان برای خرید بالای/)).not.toBeInTheDocument()
  })

  it('exposes contextual help on a commerce route when enabled', () => {
    setHelperEnabled(true)
    try {
      render(
        <MemoryRouter initialEntries={['/cart']}>
          <ToastProvider>
            <AuthProvider {...testAuthProps(new MemorySessionStore())}>
              <CartProvider api={commerceStub()}>
                <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}>
                  <Routes>
                    <Route element={<AppLayout />}>
                      <Route path="/cart" element={<span>cart outlet</span>} />
                    </Route>
                  </Routes>
                </CatalogProvider>
              </CartProvider>
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>,
      )
      expect(screen.getByRole('button', { name: 'راهنمای این صفحه' })).toBeVisible()
      act(() => startTour('shopping'))
      expect(screen.getByRole('region', { name: 'راهنمای تعاملی' })).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'بستن راهنما' }))
      expect(screen.getByRole('button', { name: 'راهنمای این صفحه' })).toBeVisible()
    } finally {
      stopTour()
      setHelperEnabled(null)
    }
  })

  it('opens the shared login dialog from an anonymous commerce route', async () => {
    const store = new MemorySessionStore()
    render(
      <MemoryRouter initialEntries={['/cart']}>
        <ToastProvider>
          <AuthProvider {...testAuthProps(store)}>
            <CartProvider api={commerceStub()}>
              <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}><Routes>
                <Route element={<AppLayout />}>
                  <Route path="/cart" element={<CartPage />} />
                </Route>
              </Routes></CatalogProvider>
            </CartProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    )

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'ورود با موبایل و ادامه خرید',
      }),
    )

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('شماره موبایل')).toBeInTheDocument()
  })
})
