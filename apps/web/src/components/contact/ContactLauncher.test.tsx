import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHelperEnabled, setHelperOpen } from '../../lib/help-tour-state'
import { jsonRequest } from '../../lib/auth/request'
import { ContactLauncher } from './ContactLauncher'
import { useSupportChatAvailability } from './use-support-chat-availability'

vi.mock('../../lib/auth/request', () => ({ jsonRequest: vi.fn() }))
const links = [
  { id: 'ig', channel: 'instagram', label: 'اینستاگرام', value: 'https://instagram.com/iraniyaragh' },
  { id: 'wa', channel: 'whatsapp', label: 'واتس‌اپ', value: 'https://wa.me/989000000000' },
  { id: 'bale', channel: 'bale', label: 'بله', value: 'https://ble.ir/iraniyaragh' },
  { id: 'phone', channel: 'phone', label: 'تلفن', value: '02112345678' },
] as const

const mount = () => render(<MemoryRouter><ContactLauncher /></MemoryRouter>)
beforeEach(() => { setHelperEnabled(true); setHelperOpen(false); vi.mocked(jsonRequest).mockResolvedValue({ data: { links } } as never) })
afterEach(() => { setHelperEnabled(null); setHelperOpen(false); vi.clearAllMocks(); vi.unstubAllGlobals() })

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
  const live = useSupportChatAvailability(shop, preview)
  return <ContactLauncher supportPreview={(!shop && preview) || live} />
}

it('switches from confirmed production chat to ordinary contacts on a failed check', async () => {
  const availability = vi.fn()
    .mockResolvedValueOnce(Response.json({ data: { enabled: true } }))
    .mockRejectedValueOnce(new Error('offline'))
  vi.stubGlobal('fetch', availability)
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
  await waitFor(() => expect(trigger).toHaveTextContent('پشتیبانی'))
  expect(availability).toHaveBeenCalledWith('/api/v1/support-chat/availability',
    expect.objectContaining({ credentials: 'omit', cache: 'no-store', redirect: 'error' }))
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(trigger).toHaveTextContent('ارتباط با ما'))
  fireEvent.click(trigger)
  expect(screen.getByRole('link', { name: 'تلفن' })).toHaveAttribute('href', 'tel:02112345678')
})

it.each([{ shop: true }, { preview: true }])('does not request production availability in shop or preview (%j)', async props => {
  const availability = vi.fn()
  vi.stubGlobal('fetch', availability)
  render(<MemoryRouter><RuntimeLauncher {...props} /></MemoryRouter>)
  const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
  expect(trigger).toHaveTextContent(props.preview ? 'پشتیبانی' : 'ارتباط با ما')
  expect(availability).not.toHaveBeenCalled()
})

it('rejects a malformed production availability payload and retains contacts', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data: { enabled: 'true' } })))
  render(<MemoryRouter><RuntimeLauncher /></MemoryRouter>)
  const trigger = await screen.findByRole('button', { name: 'راه‌های ارتباط با فروشگاه' })
  expect(trigger).toHaveTextContent('ارتباط با ما')
})
