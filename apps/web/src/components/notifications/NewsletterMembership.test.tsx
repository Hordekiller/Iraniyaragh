import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NewsletterMembership } from './NewsletterMembership'
import { AuthApiError } from '../../lib/auth/errors'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  identityVersion: 1,
}))
vi.mock('../../state/auth-context', () => ({
  useAuth: () => ({
    request: Object.assign(mocks.request, { forCurrentPrincipal: () => mocks.request }),
    state: { phase: 'authenticated' },
    identityVersion: mocks.identityVersion,
  }),
}))

function snapshot(enabled = false, available = true, generation = 1) {
  return { data: { consentVersion: 'v1', channels: { sms: { available, verified: true, enabled, generation }, email: { available: false, verified: false, enabled: false, generation: 0 } } } }
}

async function optIn() {
  const button = await screen.findByRole('button', { name: 'ثبت عضویت پیامک' })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /با دریافت خبرهای محصولات/ }))
  fireEvent.click(button)
}

describe('newsletter membership', () => {
  beforeEach(() => {
    mocks.request.mockReset().mockResolvedValue(snapshot())
    mocks.identityVersion = 1
  })

  it('requires separate explicit consent and waits for server success', async () => {
    let finish: (result: unknown) => void = () => {}
    mocks.request.mockResolvedValueOnce(snapshot()).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    render(<NewsletterMembership />)
    await optIn()
    expect(screen.queryByText('عضویت شما در خبرنامه ثبت شد.')).not.toBeInTheDocument()
    expect(mocks.request.mock.calls[1]).toEqual([
      '/api/v1/notifications/newsletter/me',
      expect.objectContaining({ method: 'PUT', json: { channel: 'SMS', enabled: true, consentVersion: 'v1', expectedGeneration: 1 }, headers: { 'Idempotency-Key': expect.any(String) } }),
    ])
    await act(async () => finish(snapshot(true)))
    expect(await screen.findByText('عضویت شما در خبرنامه ثبت شد.')).toBeVisible()
  })
  it('allows withdrawal even when the service is not available', async () => {
    mocks.request.mockResolvedValueOnce(snapshot(true, false)).mockResolvedValueOnce(snapshot(false, false))
    render(<NewsletterMembership />)
    fireEvent.click(await screen.findByRole('button', { name: 'لغو عضویت پیامک' }))
    expect(await screen.findByText('لغو عضویت شما ثبت شد.')).toBeVisible()
    expect(mocks.request.mock.calls[1]?.[1]?.json).toEqual({ channel: 'SMS', enabled: false, consentVersion: 'v1' })
  })
  it('does not treat a lost response as success and retries the exact idempotency key', async () => {
    mocks.request.mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce(snapshot(true))
    render(<NewsletterMembership />)
    await optIn()
    expect(await screen.findByRole('alert')).toHaveTextContent(/نتیجهٔ درخواست تأیید نشد/)
    fireEvent.click(screen.getByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }))
    await screen.findByText('عضویت شما در خبرنامه ثبت شد.')
    expect(mocks.request.mock.calls[2]).toEqual(mocks.request.mock.calls[1])
  })
  it('ignores stale state from a previous identity', async () => {
    let finish: (result: unknown) => void = () => {}
    mocks.request.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(snapshot())
    const page = render(<NewsletterMembership />)
    mocks.identityVersion = 2
    page.rerender(<NewsletterMembership />)
    await screen.findByRole('button', { name: 'ثبت عضویت پیامک' })
    await act(async () => finish(snapshot(true)))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'لغو عضویت پیامک' })).not.toBeInTheDocument())
  })
  it('fails closed on malformed responses without exposing an opt-in control', async () => {
    mocks.request.mockResolvedValueOnce({ data: {} })
    render(<NewsletterMembership />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/دریافت وضعیت عضویت امکان‌پذیر نشد/)
    expect(screen.queryByRole('button', { name: 'ثبت عضویت پیامک' })).not.toBeInTheDocument()
  })
})

describe('newsletter generation conflicts', () => {
  beforeEach(() => {
    mocks.request.mockReset()
    mocks.identityVersion = 1
  })
  it('requires a fresh read and a new explicit consent after a stale generation conflict', async () => {
    mocks.request.mockResolvedValueOnce(snapshot(false, true, 2))
      .mockRejectedValueOnce(new AuthApiError({ code: 'CONFLICT', message: 'generation conflict', statusCode: 409 }))
      .mockResolvedValueOnce(snapshot(false, true, 3))
      .mockResolvedValueOnce(snapshot(true, true, 4))
    render(<NewsletterMembership />)
    await optIn()
    expect(await screen.findByRole('alert')).toHaveTextContent(/وضعیت عضویت تغییر کرده است/)
    expect(screen.queryByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'دریافت دوبارهٔ وضعیت' }))
    const next = await screen.findByRole('button', { name: 'ثبت عضویت پیامک' })
    expect(next).toBeDisabled()
    expect(mocks.request).toHaveBeenCalledTimes(3)
    await optIn()
    await screen.findByText('عضویت شما در خبرنامه ثبت شد.')
    expect(mocks.request.mock.calls[1]?.[1]?.json.expectedGeneration).toBe(2)
    expect(mocks.request.mock.calls[3]?.[1]?.json.expectedGeneration).toBe(3)
    expect(mocks.request.mock.calls[3]?.[1]?.headers).not.toEqual(mocks.request.mock.calls[1]?.[1]?.headers)
  })
  it('does not enable newsletter on a legacy response without generation', async () => {
    const legacy = { data: { consentVersion: 'v1', channels: { sms: { available: true, verified: true, enabled: false }, email: { available: false, verified: false, enabled: false } } } }
    mocks.request.mockResolvedValueOnce(legacy)
    render(<NewsletterMembership />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/دریافت وضعیت عضویت امکان‌پذیر نشد/)
    expect(screen.queryByRole('button', { name: 'ثبت عضویت پیامک' })).not.toBeInTheDocument()
  })
})

describe('SMS-only membership presentation', () => {
  it('never offers email enrollment even if a legacy server reports email available', async () => {
    mocks.request.mockReset().mockResolvedValueOnce({ data: { ...snapshot().data,
      channels: { ...snapshot().data.channels, email: { available: true, verified: true, enabled: false, generation: 0 } } } })
    render(<NewsletterMembership />)
    await screen.findByRole('button', { name: 'ثبت عضویت پیامک' })
    expect(screen.queryByRole('heading', { name: 'ایمیل' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ثبت عضویت ایمیل' })).not.toBeInTheDocument()
  })
  it('preserves withdrawal of an existing legacy consent without offering new email enrollment', async () => {
    const legacy = snapshot().data
    legacy.channels.email = { available: false, verified: true, enabled: true, generation: 2 }
    mocks.request.mockReset().mockResolvedValueOnce({ data: legacy }).mockResolvedValueOnce(snapshot())
    render(<NewsletterMembership />)
    fireEvent.click(await screen.findByRole('button', { name: 'لغو عضویت ایمیل' }))
    await screen.findByText('لغو عضویت شما ثبت شد.')
    expect(mocks.request).toHaveBeenLastCalledWith('/api/v1/notifications/newsletter/me',
      expect.objectContaining({json: {channel: 'EMAIL', enabled: false, consentVersion: 'v1'}}))
  })
})
