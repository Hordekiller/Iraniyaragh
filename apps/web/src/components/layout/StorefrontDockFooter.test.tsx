import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { renderToString } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { MobileBottomNav } from './MobileBottomNav'
import { jsonRequest } from '../../lib/auth/request'
import { SiteFooter } from './SiteFooter'
import { FooterSettingsContext } from '../../lib/footer-settings-context'
import { defaultStorefrontFooter, defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs'

vi.mock('../../lib/auth/request', () => ({ jsonRequest: vi.fn() }))
const auth = vi.hoisted(() => ({ phase: 'authenticated' }))
vi.mock('../../state/auth-context', () => ({ useAuth: () => ({ state: auth }) }))
vi.mock('../../lib/shop-navigation', () => ({ useShopNavigation: () => true }))
vi.mock('../../lib/blog-nav-context', () => ({ useHasBlog: () => true }))

beforeEach(() => { vi.mocked(jsonRequest).mockReset(); auth.phase = 'authenticated' })

function showDock(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><MobileBottomNav onOpenLogin={vi.fn()} onOpenSearch={vi.fn()} /></MemoryRouter>)
}

it.each(['/account', '/account/addresses', '/orders', '/orders/example'])('shows one customer dock on %s', path => {
  showDock(path)
  const dock = within(screen.getByRole('navigation', { name: 'ناوبری سریع حساب کاربری' }))
  expect(screen.queryByRole('navigation', { name: 'ناوبری پایین' })).not.toBeInTheDocument()
  for (const [label, href] of [['خانه', '/'], ['فروشگاه', '/shop'], ['سفارش‌ها', '/orders'], ['حساب کاربری', '/account'], ['راهنما و پشتیبانی', '/help']]) {
    expect(dock.getByRole('link', { name: label })).toHaveAttribute('href', href)
  }
  expect(dock.getByRole('link', { current: 'page' })).toHaveAttribute('href', path.startsWith('/orders') ? '/orders' : '/account')
})

it.each(['/shop', '/checkout', '/accounting'])('preserves the regular mobile navigation on %s', path => {
  showDock(path)
  expect(screen.getByRole('navigation', { name: 'ناوبری پایین' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: 'ناوبری سریع حساب کاربری' })).not.toBeInTheDocument()
})

it('preserves the guest mobile navigation on private routes', () => {
  auth.phase = 'anonymous'
  showDock('/account')
  expect(screen.getByRole('navigation', { name: 'ناوبری پایین' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: 'ناوبری سریع حساب کاربری' })).not.toBeInTheDocument()
})

it('renders closed native disclosure and retains footer discovery links in initial HTML', () => {
  render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  const details = screen.getByText('اطلاعات و پیوندهای فروشگاه').closest('details')
  expect(details).not.toBeNull()
  expect(details).not.toHaveAttribute('open')
  for (const href of ['/contact', '/help', '/blog', '/policies/privacy', '/policies/terms']) {
    expect(details?.querySelector(`a[href="${href}"]`)).not.toBeNull()
  }
})

it('loads the published seal only after opening the footer; renders trustseal URLs from bounded fields', async () => {
  vi.mocked(jsonRequest).mockResolvedValue({ data: { links: [], trustSeal: { id: '42', code: '0123456789abcdef' } } })
  const view = render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  const details = view.container.querySelector('details')!
  expect(screen.queryByRole('link', { name: /نماد اعتماد/ })).toBeNull()
  expect(jsonRequest).not.toHaveBeenCalled()
  details.open = true
  fireEvent(details, new Event('toggle', { bubbles: true }))
  const seal = await screen.findByRole('link', { name: /نماد اعتماد/ })
  expect(seal).toHaveAttribute('href', 'https://trustseal.enamad.ir/?id=42&Code=0123456789abcdef')
})

it.each([null, { id: '42', code: 'https://evil.example/' }])('omits an unpublished or invalid seal reference %j', async trustSeal => {
  vi.mocked(jsonRequest).mockResolvedValue({ data: { links: [], trustSeal } })
  const view = render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  const details = view.container.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle', { bubbles: true }))
  await waitFor(() => expect(screen.queryByText('در حال دریافت نماد اعتماد…')).toBeNull())
  expect(screen.queryByRole('link', { name: /نماد اعتماد/ })).toBeNull()
})
it('renders the original approved reference if older API omits the optional property', async () => {
  vi.mocked(jsonRequest).mockResolvedValue({ data: { links: [] } })
  const view = render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  const details = view.container.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle', { bubbles: true }))
  const seal = await screen.findByRole('link', { name: /نماد اعتماد/ })
  expect(seal.getAttribute('href')).toMatch(/^https:\/\/trustseal\.enamad\.ir\/\?id=8119011&Code=/)
})
it('deduplicates repeated toggle while open, reports loading/failure, and retries on close/reopen', async () => {
  let rejectRead: (e: Error) => void = () => {}
  vi.mocked(jsonRequest).mockImplementationOnce(() => new Promise((_, reject) => { rejectRead = reject }))
  vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { links: [], trustSeal: null } })
  const view = render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  const details = view.container.querySelector('details')!
  const toggle = (open: boolean) => { details.open = open; fireEvent(details, new Event('toggle', { bubbles: true })) }
  toggle(true)
  toggle(true)
  expect(jsonRequest).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('status')).toHaveTextContent('در حال دریافت')
  rejectRead(new Error('network'))
  await screen.findByText(/دریافت نماد اعتماد انجام نشد/)
  expect(screen.queryByRole('link', { name: /نماد اعتماد/ })).toBeNull()
  toggle(false)
  toggle(true)
  await waitFor(() => expect(jsonRequest).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  expect(screen.queryByRole('link', { name: /نماد اعتماد/ })).toBeNull()
})

it('SSR includes footer navigation, but no issuer images or badge fetch', () => {
  const html = renderToString(<MemoryRouter><SiteFooter /></MemoryRouter>)
  expect(html).toContain('/contact')
  expect(html).not.toContain('trustseal.enamad.ir')
  expect(html).not.toContain('/media/products/safe.webp')
  expect(jsonRequest).not.toHaveBeenCalled()
})

it('loads only first-party, live, published generic badge images during footer disclosure', async () => {
  const valid = { id: 'safe', label: 'Test issuer badge', issuerDomain: 'issuer.example.org', verificationUrl: 'https://issuer.example.org/check', expiresAt: null,
    image: { url: '/media/products/safe.webp', width: 240, height: 120 } }
  vi.mocked(jsonRequest).mockResolvedValue({ data: { links: [], trustSeal: null, trustBadges: [
    valid,
    { ...valid, id: 'foreign', label: 'External image', image: { ...valid.image, url: 'https://issuer.example.org/logo.png' } },
    { ...valid, id: 'traversal', label: 'Unsafe path', image: { ...valid.image, url: '/media/../api/private' } },
    { ...valid, id: 'expired', label: 'Expired badge', expiresAt: '2000-01-01T00:00:00Z' },
    { ...valid, id: 'unsafe', label: 'Unsafe link', verificationUrl: 'javascript:alert(1)' },
  ] } })
  const view = render(<MemoryRouter><SiteFooter /></MemoryRouter>)
  expect(jsonRequest).not.toHaveBeenCalled()
  const details = view.container.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle', { bubbles: true }))
  const link = await screen.findByRole('link', { name: /Test issuer badge/ })
  expect(link).toHaveAttribute('href', valid.verificationUrl)
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.getByAltText(valid.label)).toHaveAttribute('src', valid.image.url)
  expect(screen.getByAltText(valid.label)).toHaveAttribute('loading', 'lazy')
  expect(screen.queryByAltText('External image')).toBeNull()
  expect(screen.queryByAltText('Expired badge')).toBeNull()
  expect(screen.queryByAltText('Unsafe path')).toBeNull()
  expect(screen.queryByAltText('Unsafe link')).toBeNull()
  expect(jsonRequest).toHaveBeenCalledWith('/api/v1/catalog/storefront-contacts?includeTrustBadges=1', expect.anything())
  details.open = false
  fireEvent(details, new Event('toggle', { bubbles: true }))
  expect(screen.queryByAltText(valid.label)).toBeNull()
})

it('uses published public identity in initial footer HTML without eagerly loading trust seals', () => {
  const identity = { footerTagline: 'عبارت آزمایشی', organizationDescription: 'معرفی آزمایشی' }
  const html = renderToString(<MemoryRouter><FooterSettingsContext.Provider value={{ ...defaultStorefrontFooter(), identity }}><SiteFooter /></FooterSettingsContext.Provider></MemoryRouter>)
  expect(html).toContain(identity.footerTagline)
  expect(html).toContain(identity.organizationDescription)
  expect(html).not.toContain(defaultStorefrontIdentity().footerTagline)
  expect(jsonRequest).not.toHaveBeenCalled()
})

it('preserves the original tagline for a legacy layout-only provider', () => {
  const html = renderToString(<MemoryRouter><FooterSettingsContext.Provider value={defaultStorefrontFooter()}><SiteFooter /></FooterSettingsContext.Provider></MemoryRouter>)
  expect(html).toContain(defaultStorefrontIdentity().footerTagline)
  expect(html).not.toContain(defaultStorefrontIdentity().organizationDescription)
  expect(jsonRequest).not.toHaveBeenCalled()
})
