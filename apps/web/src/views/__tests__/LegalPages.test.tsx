import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PrivacyPage } from '../PrivacyPage'
import { TermsPage } from '../TermsPage'
import { AboutPage, ContactPage } from '../StoreInfoPages'

const returns = vi.hoisted(() => ({ answer: (): Promise<unknown> => Promise.resolve({ data: { enabled: false } }) }))
vi.mock('../../lib/auth/request', () => ({ jsonRequest: vi.fn(() => returns.answer()) }))

describe('restored legal pages', () => {
  beforeEach(() => { returns.answer = () => Promise.resolve({ data: { enabled: false } }) })
  it('describes server-held guest carts and actual customer self-service without invented contacts', () => {
    render(<MemoryRouter><PrivacyPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'حریم خصوصی' })).toBeInTheDocument()
    expect(screen.getByText(/سبد مهمان در سامانهٔ فروشگاه نگهداری/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'حساب کاربری' })).toHaveAttribute('href', '/account')
    expect(screen.getByText(/بستن دائمی حساب در حال حاضر فراهم نیست/)).toBeInTheDocument()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    expect(screen.getByRole('link', { name: 'مرکز راهنمای مشتری' })).toHaveAttribute('href', '/help')
  })
  it('offers verified navigation to shopping, guidance, custom doors and order tracking from the about and contact pages', () => {
    const { unmount } = render(<MemoryRouter><AboutPage /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'دسته‌بندی کالاها' })).toHaveAttribute('href', '/categories')
    expect(screen.getByRole('link', { name: 'سفارش درب سفارشی' })).toHaveAttribute('href', '/custom-doors')
    expect(screen.getAllByRole('link', { name: 'مرکز راهنمای مشتری' }).every(link => link.getAttribute('href') === '/help')).toBe(true)
    expect(screen.getByRole('link', { name: 'سفارش‌های من' })).toHaveAttribute('href', '/orders')
    unmount()
    render(<MemoryRouter><ContactPage /></MemoryRouter>)
    expect(screen.getByText(/پیش از مراجعهٔ حضوری، زمان مراجعه/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'سفارش‌های من' })).toHaveAttribute('href', '/orders')
  })
  it('shows the enabled pickup process separately from the online statutory right', async () => {
    returns.answer = () => Promise.resolve({ data: { enabled: true } })
    render(<MemoryRouter><TermsPage /></MemoryRouter>)
    expect(await screen.findByText(/رویهٔ تکمیلی فروشگاه برای تحویل حضوری/)).toBeInTheDocument()
    expect(screen.getByText(/از زمان صدور فاکتور/)).toBeInTheDocument()
    expect(screen.getByText(/استرداد وجه پس از ثبت مرجوعی توسط فروشگاه و به‌صورت دستی انجام می‌شود/)).toBeInTheDocument()
    expect(screen.getByText(/شامل کالای ساخت سفارشی نیست و حقوق قانونی خرید آنلاین را محدود نمی‌کند/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'راهنمای مرجوعی و گارانتی' })).toHaveAttribute('href', '/help/returns-support')
  })
  it.each([
    ['switched off', () => Promise.resolve({ data: { enabled: false } })],
    ['unreachable', () => Promise.reject(new Error('offline'))],
    ['malformed', () => Promise.resolve({ data: { enabled: 'yes' } })],
  ])('hides only the optional pickup window when returns are %s', async (_name, answer) => {
    returns.answer = answer as () => Promise<unknown>
    render(<MemoryRouter><TermsPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByText(/حق انصراف خرید غیرحضوری/)).toBeInTheDocument())
    expect(screen.queryByText(/۲ روز کاری/)).not.toBeInTheDocument()
    expect(screen.queryByText(/۱ هفته/)).not.toBeInTheDocument()
  })
  it('keeps unapproved return policies explicit and never promises payment-provider availability', () => {
    render(<MemoryRouter><TermsPage /></MemoryRouter>)
    expect(screen.getByText(/در صورت فعال بودن درگاه/)).toBeInTheDocument()
    expect(screen.getByText(/ثبت سفارش به معنی پرداخت نیست/)).toBeInTheDocument()
    expect(screen.getByText(/مدت اعتبار یک پیشنهاد خاص/)).toBeInTheDocument()
    expect(screen.getByText(/این مسیر حقوق قانونی مصرف‌کننده را محدود نمی‌کند/)).toBeInTheDocument()
    expect(screen.queryByText(/در انتظار اعلام فروشنده|از خود نمی‌سازد/)).toBeNull()
    expect(screen.getByRole('link', { name: 'حریم خصوصی' })).toHaveAttribute('href', '/policies/privacy')
  })
})
