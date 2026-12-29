import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHelperEnabled, setHelperOpen } from '../../lib/help-tour-state'
import { jsonRequest } from '../../lib/auth/request'
import { ContactLauncher } from './ContactLauncher'

vi.mock('../../lib/auth/request', () => ({ jsonRequest: vi.fn() }))
const links = [
  { id: 'ig', channel: 'instagram', label: 'اینستاگرام', value: 'https://instagram.com/iraniyaragh' },
  { id: 'wa', channel: 'whatsapp', label: 'واتس‌اپ', value: 'https://wa.me/989000000000' },
  { id: 'bale', channel: 'bale', label: 'بله', value: 'https://ble.ir/iraniyaragh' },
  { id: 'phone', channel: 'phone', label: 'تلفن', value: '02112345678' },
] as const

const mount = () => render(<MemoryRouter><ContactLauncher /></MemoryRouter>)
beforeEach(() => { setHelperEnabled(true); setHelperOpen(false); vi.mocked(jsonRequest).mockResolvedValue({ data: { links } } as never) })
afterEach(() => { setHelperEnabled(null); setHelperOpen(false); vi.resetAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('ContactLauncher', () => {
  it('uses a single preview launcher with art, help and existing channels; Escape returns focus', async () => {
    render(<MemoryRouter><ContactLauncher supportPreview /></MemoryRouter>)
    const triggers = screen.getAllByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
    expect(triggers).toHaveLength(1)
    expect(triggers[0].closest('.support-preview-launcher')).not.toBeNull()
    expect(triggers[0].querySelector('img')).toHaveAttribute('src', '/support-chat.webp')
    fireEvent.click(triggers[0])
    fireEvent.click(screen.getByRole('button', { name: /^راهنما$/ }))
    expect(screen.getByRole('link', { name: 'مرکز راهنمای مشتری' })).toHaveAttribute('href', '/help')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'مرجوعي' } })
    expect(screen.getByRole('link', { name: /مرجوعی و خدمات/ })).toHaveAttribute('href', '/help/returns-support')
    expect(screen.queryByRole('link', { name: /پیگیری سفارش/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^خانه$/ }))
    expect(await screen.findByRole('link', { name: 'تلفن' })).toHaveAttribute('href', 'tel:02112345678')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(triggers[0]).toHaveFocus()
    expect(triggers[0]).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows the configured channels, uses safe link targets, and closes on Escape', async () => {
    mount()
    const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'اینستاگرام' })).toHaveAttribute('href', 'https://instagram.com/iraniyaragh')
    expect(screen.getByRole('link', { name: 'واتس‌اپ' })).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'بله' })).toHaveAttribute('href', 'https://ble.ir/iraniyaragh')
    expect(screen.getByRole('link', { name: 'تلفن' })).toHaveAttribute('href', 'tel:02112345678')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('hides unconfigured and unsafe channels and avoids the open helper', async () => {
    vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { links: [{ ...links[0], value: 'javascript:alert(1)' }] } } as never)
    const { unmount } = mount()
    await waitFor(() => expect(jsonRequest).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })).toBeNull()
    unmount()
    vi.mocked(jsonRequest).mockResolvedValue({ data: { links } } as never)
    setHelperOpen(true)
    mount()
    await waitFor(() => expect(jsonRequest).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })).toBeNull()
  })
})


function RuntimeLauncher({ shop = false, preview = false }: { shop?: boolean; preview?: boolean }) {
  return <ContactLauncher supportPreview={!shop && preview} allowLiveSupport={!shop} supportPanel={<input aria-label="متن گفت‌وگو" />} />
}

const launcher = () => screen.getByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
const visibility = () => fireEvent(document, new Event('visibilitychange'))
const available = { data: { links, supportChatAvailable: true } } as never

it('keeps the shell, open panel and ordinary contacts through a failed check and recovery', async () => {
  vi.mocked(jsonRequest).mockResolvedValueOnce(available)
    .mockRejectedValueOnce(new Error('transport failure')).mockResolvedValueOnce(available)
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  const trigger = launcher()
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('button', { name: 'شروع گفت‌وگو' }))
  expect(screen.getByRole('textbox', { name: 'متن گفت‌وگو' })).toBeVisible()
  expect(jsonRequest).toHaveBeenCalledWith('/api/v1/catalog/storefront-contacts',
    expect.objectContaining({ credentials: 'omit', timeoutMs: 4000 }))

  visibility()
  expect(await screen.findByText('بررسی دسترسی به گفت‌وگو ممکن نشد.')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'متن گفت‌وگو' })).toBeNull()
  expect(screen.getByRole('link', { name: /تماس با فروشگاه/ })).toHaveAttribute('href', '/contact')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(launcher()).toBe(trigger)
  fireEvent.click(screen.getByRole('button', { name: /^خانه$/ }))
  expect(screen.getByRole('link', { name: 'تلفن' })).toHaveAttribute('href', 'tel:02112345678')
  visibility()
  expect(await screen.findByRole('button', { name: 'شروع گفت‌وگو' })).toBeVisible()
  expect(jsonRequest).toHaveBeenCalledTimes(3)
})

it.each([{ shop: true }, { preview: true }, {}])('keeps modes on one anonymous request (%j)', async props => {
  if (props.shop) vi.mocked(jsonRequest).mockResolvedValueOnce(available)
  render(<MemoryRouter><RuntimeLauncher {...props} /></MemoryRouter>)
  const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
  expect(trigger).toHaveTextContent(props.shop ? 'ارتباط با ما' : 'پشتیبانی')
  expect(jsonRequest).toHaveBeenCalledTimes(1)
})

it('offers contact during the first slow request, deduplicates refresh and rejects malformed availability', async () => {
  let finish: (value: never) => void = () => undefined
  vi.mocked(jsonRequest).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  fireEvent.click(launcher())
  expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی')
  expect(screen.getByRole('link', { name: 'تماس با فروشگاه' })).toHaveAttribute('href', '/contact')
  expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).toBeNull()
  visibility()
  visibility()
  expect(jsonRequest).toHaveBeenCalledTimes(1)
  await act(async () => finish({ data: { links, supportChatAvailable: 'true' } } as never))
  expect(screen.getByRole('status')).toHaveTextContent('بررسی دسترسی')
  expect(screen.getByRole('link', { name: 'تلفن' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).toBeNull()
})

it('leaves feature-off chat unmounted and keeps accessible focus and controls', async () => {
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  const trigger = launcher()
  fireEvent.click(trigger)
  expect(await screen.findByText('گفت‌وگو در حال حاضر در دسترس نیست.')).toBeVisible()
  expect(document.getElementById(trigger.getAttribute('aria-controls')!)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'پیام‌رسان' }))
  expect(screen.queryByRole('textbox', { name: 'متن گفت‌وگو' })).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(trigger).not.toHaveAttribute('aria-controls')
})

it('ignores a late online result after disconnect and rechecks once upon reconnect', async () => {
  const network = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
  let finish: (value: never) => void = () => undefined
  vi.mocked(jsonRequest).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  fireEvent.click(launcher())
  network.mockReturnValue(false)
  fireEvent(window, new Event('offline'))
  expect(screen.getByRole('status')).toHaveTextContent('اتصال اینترنت برقرار نیست.')
  network.mockReturnValue(true)
  fireEvent(window, new Event('online'))
  expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی')
  expect(jsonRequest).toHaveBeenCalledTimes(1)
  await act(async () => finish(available))
  expect(jsonRequest).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('status')).toHaveTextContent('گفت‌وگو در حال حاضر در دسترس نیست.')
  expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).toBeNull()
})

it('keeps a single request and open panel over successive route transitions', async () => {
  function Navigation() {
    const navigate = useNavigate()
    const location = useLocation()
    return <button onClick={() => navigate(location.pathname === '/products/example' ? '/cart' : '/products/example')}>تغییر مسیر</button>
  }
  render(<MemoryRouter><RuntimeLauncher /><Navigation /></MemoryRouter>)
  const trigger = launcher()
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('button', { name: /^راهنما$/ }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'مرجوعی' } })
  const navigation = screen.getByRole('button', { name: 'تغییر مسیر' })
  fireEvent.click(navigation)
  expect(trigger.closest('.contact-launcher-product')).not.toBeNull()
  fireEvent.click(navigation)
  expect(launcher()).toBe(trigger)
  expect(screen.getByRole('searchbox')).toHaveValue('مرجوعی')
  expect(jsonRequest).toHaveBeenCalledTimes(1)
})

it('does not recheck while hidden and drops expired availability when visible again', async () => {
  const time = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  vi.mocked(jsonRequest).mockResolvedValueOnce(available)
    .mockImplementationOnce(() => new Promise(() => undefined))
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  fireEvent.click(launcher())
  expect(await screen.findByRole('button', { name: 'شروع گفت‌وگو' })).toBeVisible()
  visible.mockReturnValue('hidden')
  time.mockReturnValue(80_000)
  visibility()
  expect(jsonRequest).toHaveBeenCalledTimes(1)
  visible.mockReturnValue('visible')
  visibility()
  expect(jsonRequest).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی')
  expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).toBeNull()
})

it('offers contact while initially offline and checks availability when the connection returns', async () => {
  const network = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
  vi.mocked(jsonRequest).mockResolvedValueOnce(available)
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  fireEvent.click(launcher())
  expect(screen.getByRole('status')).toHaveTextContent('اتصال اینترنت برقرار نیست.')
  expect(screen.getByRole('link', { name: 'تماس با فروشگاه' })).toBeVisible()
  expect(jsonRequest).not.toHaveBeenCalled()
  network.mockReturnValue(true)
  fireEvent(window, new Event('online'))
  expect(await screen.findByRole('button', { name: 'شروع گفت‌وگو' })).toBeVisible()
  expect(jsonRequest).toHaveBeenCalledTimes(1)
})

it('times out a response stalled after headers and allows a later refresh', async () => {
  const real = await vi.importActual<typeof import('../../lib/auth/request')>('../../lib/auth/request')
  vi.useFakeTimers()
  try {
    const fetch = vi.fn()
      .mockImplementationOnce(async (_path, options: RequestInit) => ({
        ok: true, status: 200,
        json: () => new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
        }),
      }))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: { links, supportChatAvailable: true } }) })
    vi.stubGlobal('fetch', fetch)
    vi.mocked(jsonRequest).mockImplementation(real.jsonRequest)
    render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
    fireEvent.click(launcher())
    await act(async () => {})
    expect(screen.getByRole('status')).toHaveTextContent('در حال بررسی')

    await act(async () => vi.advanceTimersByTimeAsync(4000))
    expect(screen.getByRole('status')).toHaveTextContent('بررسی دسترسی به گفت‌وگو ممکن نشد.')
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () => visibility())
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'شروع گفت‌وگو' })).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  null,
  'invalid',
  { ...links[0], id: 12 },
  { ...links[0], channel: 12 },
  { ...links[0], channel: 'unknown' },
  { ...links[0], label: 12 },
  { ...links[0], value: 12 },
])('keeps known-safe contacts and disables chat with a malformed contact row (%j)', async row => {
  vi.mocked(jsonRequest).mockResolvedValueOnce(available)
    .mockResolvedValueOnce({ data: { links: [row], supportChatAvailable: true } } as never)
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  const trigger = launcher()
  fireEvent.click(trigger)
  expect(await screen.findByRole('button', { name: 'شروع گفت‌وگو' })).toBeVisible()

  await act(async () => visibility())
  expect(launcher()).toBe(trigger)
  expect(screen.getByRole('status')).toHaveTextContent(/بررسی دسترسی/)
  expect(screen.getByRole('link', { name: 'تلفن' })).toHaveAttribute('href', 'tel:02112345678')
  expect(screen.queryByRole('button', { name: 'شروع گفت‌وگو' })).toBeNull()
})
