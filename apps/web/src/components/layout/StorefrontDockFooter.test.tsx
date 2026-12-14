import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'
import { MobileBottomNav } from './MobileBottomNav'
import { SiteFooter } from './SiteFooter'

const auth = vi.hoisted(() => ({ phase: 'authenticated' }))
vi.mock('../../state/auth-context', () => ({ useAuth: () => ({ state: auth }) }))
vi.mock('../../lib/shop-navigation', () => ({ useShopNavigation: () => true }))
vi.mock('../../lib/blog-nav-context', () => ({ useHasBlog: () => true }))

beforeEach(() => { auth.phase = 'authenticated' })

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
