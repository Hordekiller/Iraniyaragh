import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { HELP_TOPICS, helpTopic } from '../../lib/help-content'
import { tourById } from '../../lib/help-tours'
import { setHelperEnabled } from '../../lib/help-tour-state'
import { HelpPage, HelpTopicPage } from '../HelpPage'

describe('customer help center', () => {
  it('lists every topic with a link to its own page', () => {
    render(<MemoryRouter><HelpPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'مرکز راهنمای مشتری' })).toBeInTheDocument()
    for (const topic of HELP_TOPICS) expect(screen.getByRole('link', { name: new RegExp(topic.title) })).toHaveAttribute('href', `/help/${topic.slug}`)
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
  })

  it('keeps slugs unique and cross-references valid', () => {
    const slugs = HELP_TOPICS.map(topic => topic.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const topic of HELP_TOPICS) {
      for (const related of topic.related) expect(helpTopic(related), `${topic.slug} -> ${related}`).toBeDefined()
      expect(topic.action.to.startsWith('/')).toBe(true)
    }
  })

  it('renders each topic page with its steps, FAQ and customer-facing notices', () => {
    for (const topic of HELP_TOPICS) {
      const { unmount } = render(<MemoryRouter initialEntries={[`/help/${topic.slug}`]}><Routes><Route path="/help/:slug" element={<HelpTopicPage />} /></Routes></MemoryRouter>)
      expect(screen.getByRole('heading', { level: 1, name: topic.title })).toBeInTheDocument()
      expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThan(topic.sections.length - 1)
      expect(screen.queryByText(/در انتظار اعلام فروشنده|شمارهٔ ساختگی/)).toBeNull()
      unmount()
    }
  })

  it('never states payment success from a gateway return and describes returns separately from warranty', () => {
    render(<MemoryRouter initialEntries={['/help/payment']}><Routes><Route path="/help/:slug" element={<HelpTopicPage />} /></Routes></MemoryRouter>)
    expect(screen.getByText(/صرف بازگشت از درگاه/)).toBeInTheDocument()
    expect(screen.getByText(/برای پیگیری پرداخت یا سفارش، شمارهٔ سفارش را آماده داشته باشید/)).toBeInTheDocument()
    render(<MemoryRouter initialEntries={['/help/returns-support']}><Routes><Route path="/help/:slug" element={<HelpTopicPage />} /></Routes></MemoryRouter>)
    expect(screen.getByText(/دست‌کم ۷ روز کاری/)).toBeInTheDocument()
    expect(screen.getByText(/پست یا تیپاکس/)).toHaveTextContent('پیک هماهنگ‌شده')
    expect(screen.getByText(/هزینهٔ برگشت با فروشگاه است/)).toHaveTextContent('وابسته به داشتن گارانتی نیست')
    expect(screen.getByText(/گارانتی فروشگاه فقط برای کالایی است/)).toHaveTextContent('طبق همان شرایط تحت پوشش باشد')
    expect(screen.getByRole('link', { name: 'تماس با پشتیبانی فروشگاه' })).toHaveAttribute('href', '/contact')
    expect(screen.getByRole('link', { name: 'قوانین و شرایط فروش' })).toHaveAttribute('href', '/policies/terms')
  })

  it('hides the on-page tour button when the admin switch is off but keeps the written guide', () => {
    setHelperEnabled(false)
    render(<MemoryRouter><HelpTopicPage slug="checkout" /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'تکمیل سفارش: نشانی و ارسال' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /نمایش روی صفحه/ })).toBeNull()
    setHelperEnabled(null)
  })

  it('links every interactive tour to a topic and offers to start it on the real page', () => {
    for (const topic of HELP_TOPICS.filter(item => item.tour)) expect(tourById(topic.tour!), topic.slug).toBeDefined()
    setHelperEnabled(true)
    render(<MemoryRouter initialEntries={['/help/checkout']}><Routes><Route path="/help/:slug" element={<HelpTopicPage />} /></Routes></MemoryRouter>)
    expect(screen.getByRole('button', { name: /نمایش روی صفحه/ })).toBeInTheDocument()
    setHelperEnabled(null)
  })

  it('renders a topic without any router <Route> (as the Next server pages do)', () => {
    render(<MemoryRouter><HelpTopicPage slug="payment" /></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 1, name: 'پرداخت آنلاین' })).toBeInTheDocument()
  })

  it('renders the not-found page for an unknown topic', () => {
    render(<MemoryRouter initialEntries={['/help/nope']}><Routes><Route path="/help/:slug" element={<HelpTopicPage />} /></Routes></MemoryRouter>)
    expect(screen.queryByRole('heading', { name: 'مرکز راهنمای مشتری' })).toBeNull()
  })
})
