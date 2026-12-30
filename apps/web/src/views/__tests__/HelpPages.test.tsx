import { fireEvent, render, screen, within } from '@testing-library/react'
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

  it('groups each guide once and searches across groups with a keyboard-accessible reset', () => {
    render(<MemoryRouter><HelpPage /></MemoryRouter>)
    const filters = screen.getByRole('group', { name: 'دسته‌بندی راهنماها' })
    const results = screen.getByRole('navigation', { name: 'موضوع‌های راهنما' })
    const destinations = within(filters).getAllByRole('button').slice(1).flatMap(button => {
      fireEvent.click(button)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      return within(results).getAllByRole('link').map(link => link.getAttribute('href'))
    })
    expect(destinations.sort()).toEqual(HELP_TOPICS.map(topic => '/help/' + topic.slug).sort())
    const search = screen.getByRole('searchbox', { name: 'جست‌وجو در راهنما' })
    fireEvent.change(search, { target: { value: 'گارانتي' } })
    expect(within(results).getByRole('link', { name: /شرایط مرجوعی/ })).toHaveAttribute('href', '/help/returns-support')
    fireEvent.change(search, { target: { value: 'ناموجودآزمایشی' } })
    expect(screen.getByRole('status')).toHaveTextContent('موضوعی پیدا نشد')
    expect(within(results).queryAllByRole('link')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن جست‌وجو' }))
    expect(search).toHaveFocus()
    expect(within(results).getAllByRole('link')).toHaveLength(HELP_TOPICS.length)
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
      if (topic.slug === 'checkout') {
        expect(screen.getByText(/کنار روش ارسال عبارت «ارسال رایگان»/)).toHaveTextContent('در صفحهٔ تسویه‌حساب، پیش از ثبت سفارش و پرداخت')
      }
      for (const link of document.querySelectorAll('a[href^="#"]')) {
        expect(document.getElementById(link.getAttribute('href')!.slice(1))).toBeInTheDocument()
      }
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
