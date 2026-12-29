import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { AboutPage, ContactPage } from '../StoreInfoPages'

const contact = vi.hoisted(() => ({ instagram: null as string | null }))

vi.mock('../../lib/site-config', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/site-config')>(),
  get INSTAGRAM_URL() { return contact.instagram },
}))

describe('contact page social link', () => {
  it('only exposes the configured Instagram link and keeps the local support route', () => {
    contact.instagram = null
    const { rerender } = render(<MemoryRouter><ContactPage /></MemoryRouter>)
    expect(screen.queryByRole('link', { name: 'صفحهٔ اینستاگرام ایرانی یراق' })).toBeNull()
    expect(screen.getByRole('link', { name: 'سفارش‌های من' })).toHaveAttribute('href', '/orders')
    contact.instagram = 'https://www.instagram.com/fixture-account/'
    rerender(<MemoryRouter><ContactPage /></MemoryRouter>)
    const link = screen.getByRole('link', { name: 'صفحهٔ اینستاگرام ایرانی یراق' })
    expect(link).toHaveAttribute('href', contact.instagram)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: 'سفارش‌های من' })).toHaveAttribute('href', '/orders')
  })
})

it('links to payment troubleshooting and order status before another payment', () => {
  render(<MemoryRouter><ContactPage /></MemoryRouter>)
  expect(screen.getByText(/دوباره پرداخت نکنید/)).toHaveTextContent('برای بررسی وضعیت سفارش وارد بخش «سفارش‌های من» شوید')
  expect(screen.queryByRole('link', { name: /مرجوعی/ })).toBeNull()
  expect(screen.getByRole('link', { name: 'راهنمای بررسی پرداخت' })).toHaveAttribute('href', '/help/payment')
  expect(screen.getByRole('link', { name: 'بررسی وضعیت سفارش' })).toHaveAttribute('href', '/orders')
})

it('links from the about page to shopping guidance and orders', () => {
  render(<MemoryRouter><AboutPage /></MemoryRouter>)
  expect(screen.getByRole('link', { name: 'راهنمای خرید' })).toHaveAttribute('href', '/help')
  expect(screen.getByRole('link', { name: 'سفارش‌های من' })).toHaveAttribute('href', '/orders')
})
