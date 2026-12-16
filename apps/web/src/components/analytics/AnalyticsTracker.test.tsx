import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalyticsTracker } from './AnalyticsTracker'
import { ANALYTICS_MEASUREMENT_ID, CONSENT_EVENT, CONSENT_KEY, externalAnalyticsReferrer } from './analytics-policy'

const route = vi.hoisted(() => ({ pathname: '/products/hinge' }))
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }))

beforeEach(() => {
  route.pathname = '/products/hinge'
  window.localStorage.clear()
  window.dataLayer = undefined
  window.gtag = undefined
  document.getElementById('iraniyaragh-ga4')?.remove()
})
afterEach(() => {
  document.getElementById('iraniyaragh-ga4')?.remove()
  delete document.body.dataset.analyticsMeasurementId
})

describe('AnalyticsTracker consent', () => {
  it('queues Google tag commands in the supported Arguments format after consent', async () => {
    render(<AnalyticsTracker />)
    fireEvent.click(await screen.findByRole('button', { name: 'می‌پذیرم' }))
    const script = await waitFor(() => {
      const found = document.getElementById('iraniyaragh-ga4')
      expect(found).not.toBeNull()
      return found!
    })
    await waitFor(() => expect(window.dataLayer?.some(command => (command as IArguments)[0] === 'event')).toBe(true))
    const commands = window.dataLayer as IArguments[]
    expect(commands.every(command => Object.prototype.toString.call(command) === '[object Arguments]')).toBe(true)
    expect(commands.slice(0, 3).map(command => command[0])).toEqual(['js', 'consent', 'config'])
    expect(script.dataset.configured).toBe('true')
    expect(Array.from(commands.find(command => command[0] === 'config')!)).toEqual([
      'config', ANALYTICS_MEASUREMENT_ID, expect.objectContaining({ send_page_view: false }),
    ])
    expect(Array.from(commands.find(command => command[0] === 'event')!)).toEqual([
      'event', 'page_view', expect.objectContaining({ page_path: '/products/hinge' }),
    ])
    fireEvent.load(script)
    expect(commands.filter(command => command[0] === 'event')).toHaveLength(1)
  })

  it.each([
    ['G-TEST123456', 'G-TEST123456'],
    ['G-TEST123456&extra=1', ANALYTICS_MEASUREMENT_ID],
  ])('keeps the approved Google host/path and one validated ID for %s', async (candidate, expected) => {
    document.body.dataset.analyticsMeasurementId = candidate
    render(<AnalyticsTracker />)
    fireEvent.click(await screen.findByRole('button', { name: 'می‌پذیرم' }))
    const url = await waitFor(() => {
      const script = document.getElementById('iraniyaragh-ga4') as HTMLScriptElement | null
      expect(script).not.toBeNull()
      return new URL(script!.src)
    })
    expect(url.origin).toBe('https://www.googletagmanager.com')
    expect(url.pathname).toBe('/gtag/js')
    expect(Array.from(url.searchParams)).toEqual([['id', expected]])
  })

  it('loads no remote tag before consent or after rejection', async () => {
    render(<AnalyticsTracker />)
    expect(await screen.findByRole('dialog', { name: 'انتخاب آمار بازدید' })).toBeInTheDocument()
    expect(document.getElementById('iraniyaragh-ga4')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'رد می‌کنم' }))
    expect(window.localStorage.getItem(CONSENT_KEY)).toBe('rejected')
    expect(document.getElementById('iraniyaragh-ga4')).toBeNull()
  })

  it('sends a public page view without query values and suppresses private routes', async () => {
    const { rerender } = render(<AnalyticsTracker />)
    fireEvent.click(await screen.findByRole('button', { name: 'می‌پذیرم' }))
    const script = await waitFor(() => {
      const found = document.getElementById('iraniyaragh-ga4')
      expect(found).not.toBeNull()
      return found!
    })
    await waitFor(() => expect(window.dataLayer?.some(command => (command as IArguments)[0] === 'event')).toBe(true))
    expect((window.dataLayer as IArguments[]).find(command => command[0] === 'event')?.[2]).toEqual(expect.objectContaining({ page_path: '/products/hinge' }))
    const calls = vi.fn()
    window.gtag = calls
    fireEvent.load(script)
    expect(calls).not.toHaveBeenCalledWith('event', 'page_view', expect.anything())

    calls.mockClear()
    route.pathname = '/checkout'
    rerender(<AnalyticsTracker />)
    await waitFor(() => expect(calls).toHaveBeenCalledWith('consent', 'update', expect.objectContaining({ analytics_storage: 'denied' })))
    expect(calls.mock.calls.filter(call => call[1] === 'page_view')).toHaveLength(0)

    calls.mockClear()
    route.pathname = '/products/hinge'
    rerender(<AnalyticsTracker />)
    await waitFor(() => expect(calls).toHaveBeenCalledWith('event', 'page_view', expect.objectContaining({ page_path: '/products/hinge' })))
    expect(JSON.stringify(calls.mock.calls)).not.toContain('query=')
    window.dispatchEvent(new Event(CONSENT_EVENT))
  })
})

describe('external referrer privacy', () => {
  it('only preserves a valid external origin', () => {
    expect(externalAnalyticsReferrer('https://www.google.com/search?q=private#hidden', 'https://iraniyaragh.com')).toBe('https://www.google.com/')
    expect(externalAnalyticsReferrer('https://iraniyaragh.com/account?private=1', 'https://iraniyaragh.com')).toBe('')
    expect(externalAnalyticsReferrer('https://www.iraniyaragh.com/private', 'https://iraniyaragh.com')).toBe('')
    expect(externalAnalyticsReferrer('javascript:alert(1)', 'https://iraniyaragh.com')).toBe('')
    expect(externalAnalyticsReferrer('https://private:secret@google.com/search', 'https://iraniyaragh.com')).toBe('')
  })
})

it('captures only the first eligible external referrer after acceptance and preserves private-route exclusion', async () => {
  vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://www.google.com/search?q=do-not-disclose#private')
  route.pathname = '/checkout'
  const { rerender } = render(<AnalyticsTracker />)
  fireEvent.click(await screen.findByRole('button', { name: 'می‌پذیرم' }))
  expect(window.gtag).toBeUndefined()
  expect(document.getElementById('iraniyaragh-ga4')).toBeNull()

  route.pathname = '/products/hinge'
  rerender(<AnalyticsTracker />)
  const views = () => (window.dataLayer as IArguments[] | undefined)?.filter(
    command => command[0] === 'event' && command[1] === 'page_view',
  ) ?? []
  await waitFor(() => expect(views()).toHaveLength(1))
  expect(views()[0][2]).toEqual(expect.objectContaining({
    page_path: '/products/hinge',
    page_referrer: 'https://www.google.com/',
  }))
  expect(JSON.stringify(window.dataLayer)).not.toMatch(/do-not-disclose|#private/)

  route.pathname = '/category-private/account'
  rerender(<AnalyticsTracker />)
  expect(views()).toHaveLength(1)

  route.pathname = '/blog'
  rerender(<AnalyticsTracker />)
  await waitFor(() => expect(views()).toHaveLength(2))
  expect(views()[1][2]).toEqual(expect.objectContaining({ page_path: '/blog', page_referrer: '' }))

  window.localStorage.setItem(CONSENT_KEY, 'rejected')
  window.dispatchEvent(new Event(CONSENT_EVENT))
  route.pathname = '/shop'
  rerender(<AnalyticsTracker />)
  expect(views()).toHaveLength(2)
})

it('asks for expanded consent without silently widening a public-only choice', async () => {
  window.localStorage.setItem(CONSENT_KEY, 'accepted')
  document.body.dataset.analyticsFunnel = 'enabled'
  try {
    render(<AnalyticsTracker funnel />)
    expect(await screen.findByRole('dialog', { name: 'انتخاب آمار بازدید' })).toBeInTheDocument()
    expect(document.getElementById('iraniyaragh-ga4')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'رد می‌کنم' }))
    expect(window.localStorage.getItem(CONSENT_KEY)).toBe('rejected')
  } finally {
    delete document.body.dataset.analyticsFunnel
  }
})
