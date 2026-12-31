import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AnalyticsTracker } from './AnalyticsTracker'
import { ANALYTICS_MEASUREMENT_ID, CONSENT_EVENT, CONSENT_KEY, openAnalyticsSettings, externalAnalyticsReferrer } from './analytics-policy'

const expandedConsentChoice = 'accepted-funnel-v2' as const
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
    expect(await screen.findByRole('region', { name: 'انتخاب آمار بازدید' })).toBeInTheDocument()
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
    expect(await screen.findByRole('region', { name: 'انتخاب آمار بازدید' })).toBeInTheDocument()
    expect(document.getElementById('iraniyaragh-ga4')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'رد می‌کنم' }))
    expect(window.localStorage.getItem(CONSENT_KEY)).toBe('rejected')
  } finally {
    delete document.body.dataset.analyticsFunnel
  }
})


it('offers renewal only after the server reports an expired or missing capability and grants only on click', async () => {
  window.localStorage.setItem(CONSENT_KEY, expandedConsentChoice)
  document.body.dataset.analyticsFunnel = 'enabled'
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (path) => {
    if (String(path).endsWith('/status')) return { status: 200, json: async () => ({ active: false }) } as Response
    return { status: 204 } as Response
  })
  vi.stubGlobal('fetch', fetcher)
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, fn: () => Promise<unknown>) => fn() } })
  try {
    render(<AnalyticsTracker funnel />)
    expect(await screen.findByText(/مجوز موقت سنجش خرید منقضی/)).toBeInTheDocument()
    expect(fetcher.mock.calls.every(([path]) => String(path).endsWith('/status'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'می‌پذیرم' }))
    await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/grant'))).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText(/مجوز موقت سنجش خرید منقضی/)).not.toBeInTheDocument())
  } finally {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'locks')
    delete document.body.dataset.analyticsFunnel
  }
})


it('does not re-enable analytics collection on a private checkout when renewal is explicit', async () => {
  route.pathname = '/checkout'
  window.localStorage.setItem(CONSENT_KEY, expandedConsentChoice)
  document.body.dataset.analyticsFunnel = 'enabled'
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async path => String(path).endsWith('/status')
    ? {status: 200, json: async () => ({active: false})} as Response
    : {status: 204} as Response)
  vi.stubGlobal('fetch', fetcher)
  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request: (_name: string, fn: () => Promise<unknown>) => fn()}})
  window.gtag = vi.fn()
  try {
    render(<AnalyticsTracker funnel />)
    expect(await screen.findByText(/مجوز موقت سنجش خرید منقضی/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', {name: 'می‌پذیرم'}))
    await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/grant'))).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText(/مجوز موقت سنجش خرید منقضی/)).not.toBeInTheDocument())
    expect(window.gtag).not.toHaveBeenCalledWith('consent', 'update', expect.objectContaining({analytics_storage: 'granted'}))
    expect(window.gtag).not.toHaveBeenCalledWith('event', 'page_view', expect.anything())
  } finally {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'locks')
    delete document.body.dataset.analyticsFunnel
  }
})


it('never re-enables analytics after a public renewal navigates to private checkout before grant response', async () => {
  route.pathname = '/products/hinge'
  window.history.replaceState({}, '', '/products/hinge')
  localStorage.setItem(CONSENT_KEY, expandedConsentChoice)
  document.body.dataset.analyticsFunnel = 'enabled'
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { finish = resolve })
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async path => String(path).endsWith('/status')
    ? {status: 200, json: async () => ({active: false})} as Response : pending)
  vi.stubGlobal('fetch', fetcher)
  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request: (_name: string, fn: () => Promise<unknown>) => fn()}})
  const tag = vi.fn()
  window.gtag = tag
  try {
    const {rerender} = render(<AnalyticsTracker funnel />)
    fireEvent.click(await screen.findByRole('button', {name:'می‌پذیرم'}))
    await waitFor(() => expect(fetcher.mock.calls.some(([p]) => String(p).endsWith('/grant'))).toBe(true))
    route.pathname = '/checkout'
    window.history.replaceState({}, '', '/checkout?private=secret')
    tag.mockClear()
    rerender(<AnalyticsTracker funnel />)
    await waitFor(() => expect(tag).toHaveBeenCalledWith('consent','update',expect.objectContaining({analytics_storage:'denied'})))
    tag.mockClear()
    await act(async () => { finish({status:204} as Response); await pending })
    expect(tag).not.toHaveBeenCalledWith('consent','update',expect.objectContaining({analytics_storage:'granted'}))
    expect(tag).not.toHaveBeenCalledWith('event','page_view',expect.anything())
  } finally {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator,'locks')
    delete document.body.dataset.analyticsFunnel
    window.history.replaceState({}, '', '/')
  }
})

it('focuses the in-flow choice when reopened and makes both decisions available before expanding details', async () => {
  window.localStorage.setItem(CONSENT_KEY, 'rejected')
  render(<AnalyticsTracker />)
  act(() => openAnalyticsSettings())
  const choice = await screen.findByRole('region', { name: 'انتخاب آمار بازدید' })
  await waitFor(() => expect(choice).toHaveFocus())
  expect(choice.tagName).toBe('SECTION')
  expect(choice).not.toHaveAttribute('aria-modal')
  expect(screen.queryByRole('dialog', { name: 'انتخاب آمار بازدید' })).toBeNull()
  expect(choice.querySelector('details')).not.toHaveAttribute('open')
  expect(screen.getByRole('button', { name: 'می‌پذیرم' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'رد می‌کنم' })).toBeVisible()
  expect(document.getElementById('iraniyaragh-ga4')).toBeNull()
})
