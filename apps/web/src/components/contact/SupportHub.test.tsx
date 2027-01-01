import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SupportHub } from './SupportHub'

describe('SupportHub contact fallback', () => {
  it('searches all written topics and avoids duplicate quick links', async () => {
    render(<SupportHub chatStatus="unavailable" close={vi.fn()} panel={null} channels={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'راهنما' }))
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'كد معرف' } })
    expect(await screen.findByRole('link', { name: /باشگاه مشتریان/ })).toHaveAttribute('href', '/help/loyalty-discounts')
    fireEvent.change(search, { target: { value: 'مرجوعي' } })
    expect(document.querySelectorAll('a[href="/help/returns-support"]')).toHaveLength(1)
    fireEvent.change(search, { target: { value: 'واژهناشناخته' } })
    expect(screen.getByRole('status')).toHaveTextContent('نتیجه‌ای پیدا نشد')
  })

  it('offers the existing contact page directly in messages, without relying on external messaging channels', () => {
    render(<SupportHub chatStatus="available" close={vi.fn()} panel={<p role="status">گفت‌وگو بارگیری نشد.</p>} channels={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'شروع گفت‌وگو' }))
    expect(screen.getByRole('status')).toHaveTextContent('گفت‌وگو بارگیری نشد.')
    expect(screen.getByRole('link', { name: /تماس با فروشگاه/ })).toHaveAttribute('href', '/contact')
    fireEvent.click(screen.getByRole('button', { name: 'خانه' }))
    expect(screen.queryByRole('link', { name: /تماس با فروشگاه/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'پیام‌رسان' }))
    expect(screen.getByRole('link', { name: /تماس با فروشگاه/ })).toHaveAttribute('href', '/contact')
  })
})

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('fetches current published prose only on the guides tab and ignores an abandoned request', async () => {
  vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://fixture.invalid')
  let resolve!: (value: Response) => void
  const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(done => { resolve = done }))
    .mockResolvedValue(Response.json({ data: { 'help-find-products': 'راهنمای تازه جستجوی کالا' } }))
  vi.stubGlobal('fetch', fetch)
  render(<SupportHub chatStatus="unavailable" close={vi.fn()} panel={null} channels={null} />)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'راهنما' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole('button', { name: 'خانه' }))
  await act(async () => resolve(Response.json({ data: { 'help-find-products': 'پاسخ قدیمی' } })))
  fireEvent.click(screen.getByRole('button', { name: 'راهنما' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'راهنمای تازه جستجوی کالا' } })
  expect(await screen.findByRole('link', { name: /راهنمای تازه جستجوی کالا/ })).toHaveAttribute('href', '/help/find-products')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenLastCalledWith('https://fixture.invalid/api/v1/catalog/seo/help-editorial', expect.objectContaining({ credentials: 'omit', cache: 'no-store' }))
})
