import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../state/auth-context'
import { SupportChatPanel } from './SupportChatPanel'

it('offers sign-in before requesting account messages', () => {
  const request = vi.fn()
  const open = vi.fn()
  const auth = { state: { phase: 'idle' }, request, open } as unknown as AuthContextValue
  render(<AuthContext.Provider value={auth}><SupportChatPanel /></AuthContext.Provider>)
  fireEvent.click(screen.getByRole('button', { name: 'ورود به حساب' }))
  expect(open).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it('preserves the message key after network failure and shows only server-confirmed text', async () => {
  const safeRequest = vi.fn().mockResolvedValueOnce({ data: { messages: [] } })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { message: { id: 'm1', sender: 'CUSTOMER', content: 'سلام' } } })
  const auth = { state: { phase: 'authenticated', principal: {} }, identityVersion: 1, request: { forCurrentPrincipal: () => safeRequest } } as unknown as AuthContextValue
  render(<AuthContext.Provider value={auth}><SupportChatPanel /></AuthContext.Provider>)
  const textbox = screen.getByRole('textbox', { name: 'پیام پشتیبانی' })
  await waitFor(() => expect(textbox).toBeEnabled())
  fireEvent.change(textbox, { target: { value: 'سلام' } })
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پیام' }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('ثبت پیام تأیید نشد'))
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پیام' }))
  expect(await screen.findByRole('listitem')).toHaveTextContent('سلام')
  expect(safeRequest.mock.calls[1][1]).toEqual(safeRequest.mock.calls[2][1])
})

it('sends website-only messages without displaying a consent checkbox', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: { messages: [] } })
    .mockResolvedValueOnce({ data: { message: { id: 'm1', sender: 'CUSTOMER', content: 'راهنمای لولا' } } })
  const auth = { state: { phase: 'authenticated', principal: {} }, identityVersion: 1, request: { forCurrentPrincipal: () => request } } as unknown as AuthContextValue
  render(<AuthContext.Provider value={auth}><SupportChatPanel /></AuthContext.Provider>)
  const textbox = screen.getByRole('textbox', { name: 'پیام پشتیبانی' })
  await waitFor(() => expect(textbox).toBeEnabled())
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.change(textbox, { target: { value: 'راهنمای لولا' } })
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پیام' }))
  expect(await screen.findByRole('listitem')).toHaveTextContent('راهنمای لولا')
  expect(request.mock.calls[1][1]).toEqual({ json: { clientKey: expect.any(String), content: 'راهنمای لولا' } })
})

function supportAuth(identityVersion: number, scopedRequest: ReturnType<typeof vi.fn>) {
  return { state: { phase: 'authenticated', principal: {} }, identityVersion, request: { forCurrentPrincipal: () => scopedRequest } } as unknown as AuthContextValue
}

it('clears a temporary transcript error when a later poll recovers', async () => {
  vi.useFakeTimers()
  try {
    const request = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { messages: [{ id: 'm1', sender: 'OPERATOR', content: 'نمونه پاسخ رسیده' }] } })
    await act(async () => { render(<AuthContext.Provider value={supportAuth(1, request)}><SupportChatPanel /></AuthContext.Provider>) })
    expect(screen.getByRole('status')).toHaveTextContent('پیام‌ها دریافت نشدند')
    expect(screen.getByRole('textbox', { name: 'پیام پشتیبانی' })).toBeDisabled()
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(screen.getByRole('listitem')).toHaveTextContent('نمونه پاسخ رسیده')
    expect(screen.getByRole('status')).not.toHaveTextContent('پیام‌ها دریافت نشدند')
    expect(screen.getByRole('textbox', { name: 'پیام پشتیبانی' })).toBeEnabled()
  } finally { vi.useRealTimers() }
})

it('does not overlap transcript polls or show a delayed response for an old customer', async () => {
  vi.useFakeTimers()
  try {
    type Transcript = { data: { messages: { id: string; sender: string; content: string }[] } }
    let resolveOld!: (value: Transcript) => void
    const old = new Promise<Transcript>(resolve => { resolveOld = resolve })
    const previousRequest = vi.fn().mockReturnValue(old)
    const currentRequest = vi.fn().mockResolvedValue({ data: { messages: [{ id: 'new', sender: 'OPERATOR', content: 'گفتگوی حساب جدید' }] } })
    const view = render(<AuthContext.Provider value={supportAuth(1, previousRequest)}><SupportChatPanel /></AuthContext.Provider>)
    await act(async () => { await vi.advanceTimersByTimeAsync(20000) })
    expect(previousRequest).toHaveBeenCalledOnce()
    await act(async () => { view.rerender(<AuthContext.Provider value={supportAuth(2, currentRequest)}><SupportChatPanel /></AuthContext.Provider>) })
    expect(screen.getByRole('listitem')).toHaveTextContent('گفتگوی حساب جدید')
    await act(async () => { resolveOld({ data: { messages: [{ id: 'old', sender: 'OPERATOR', content: 'گفتگوی قدیمی' }] } }) })
    expect(screen.getByRole('listitem')).toHaveTextContent('گفتگوی حساب جدید')
    expect(screen.queryByText('گفتگوی قدیمی')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('requires contact before composing and sends normally without a routing control', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: {
    messages: [], contact: { required: true, verifiedMobile: '+989100000000' },
  } }).mockResolvedValueOnce({ data: { message: { id: 'm1', sender: 'CUSTOMER', content: 'راهنمای لولا' } } })
  render(<AuthContext.Provider value={supportAuth(1, request)}><SupportChatPanel /></AuthContext.Provider>)
  const phone = await screen.findByLabelText('شماره همراه تأییدشدهٔ حساب')
  expect(phone).toHaveValue('+989100000000')
  expect(screen.queryByRole('textbox', { name: 'پیام پشتیبانی' })).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.change(screen.getByLabelText('نام و نام خانوادگی'), { target: { value: 'کاربر آزمایشی' } })
  fireEvent.change(phone, { target: { value: '09120000000' } })
  expect(screen.getByRole('button', { name: 'شروع گفت‌وگو' })).toBeDisabled()
  fireEvent.change(phone, { target: { value: '۰۹۱۰۰۰۰۰۰۰۰' } })
  fireEvent.click(screen.getByRole('button', { name: 'شروع گفت‌وگو' }))
  const textbox = screen.getByRole('textbox', { name: 'پیام پشتیبانی' })
  expect(textbox).toBeEnabled()
  fireEvent.change(textbox, { target: { value: 'راهنمای لولا' } })
  fireEvent.click(screen.getByRole('button', { name: 'ثبت پیام' }))
  expect(await screen.findByRole('listitem')).toHaveTextContent('راهنمای لولا')
  expect(request.mock.calls[1][1]).toEqual({ json: {
    clientKey: expect.any(String), content: 'راهنمای لولا',
    contact: { name: 'کاربر آزمایشی', mobile: '+989100000000' },
  } })
  expect(screen.queryByLabelText('نام و نام خانوادگی')).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('does not expose image intake without backend readiness, and uses a separate exact retry key when commissioned', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: { messages: [], imageUploadAvailable: true,
    contact: { required: false, verifiedMobile: '+989100000000' } } })
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ data: { message: { id: 'image-id', sender: 'CUSTOMER', content: 'تصویر قطعه یا یراق', hasImage: true } } })
  render(<AuthContext.Provider value={supportAuth(1, request)}><SupportChatPanel /></AuthContext.Provider>)
  expect(screen.queryByRole('button', { name: 'ثبت تصویر' })).toBeNull()
  const picker = await screen.findByLabelText(/برای انتخاب یراق مناسب/)
  const selected = new File(['abc'], 'synthetic-only.jpg', { type: 'image/jpeg' })
  fireEvent.change(picker, { target: { files: [selected] } })
  fireEvent.click(screen.getByRole('button', { name: 'ثبت تصویر' }))
  await screen.findByText(/ثبت تصویر تأیید نشد/)
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'ثبت تصویر' }))
  expect(await screen.findByRole('listitem')).toHaveTextContent('تصویر قطعه یا یراق')
  expect(request.mock.calls[1][0]).toBe('/api/v1/customers/me/support-chat/images')
  expect(request.mock.calls[1][1]).toEqual({ json: { clientKey: expect.any(String), mime: 'image/jpeg', imageBase64: 'YWJj' } })
  expect(request.mock.calls[2][1]).toEqual(request.mock.calls[1][1])
  expect(screen.getByRole('button', { name: 'مشاهده تصویر خصوصی' })).toBeVisible()
})
