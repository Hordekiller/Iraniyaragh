import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReviewInvitationEditor } from './ReviewInvitationEditor'
import { AuthApiError } from '../../lib/auth/errors'

const mocks = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('../../state/auth-context', () => ({
  useAuth: () => ({ request: Object.assign(mocks.request, { forCurrentPrincipal: () => mocks.request }) }),
}))
const initial = { consentVersion: '20261227-v1', available: true, enabled: false, generation: 2, newsletterGeneration: 5 }
const enabled = { ...initial, enabled: true, generation: 3 }

describe('independent review invitation permission', () => {
  beforeEach(() => mocks.request.mockReset())
  it('is opt-in, submits both versions, and waits for confirmed state', async () => {
    mocks.request.mockResolvedValueOnce({ data: enabled })
    render(<ReviewInvitationEditor initial={initial} newsletterGeneration={5} />)
    const button = screen.getByRole('button', { name: 'ثبت اجازهٔ دعوت پیامکی' })
    expect(button).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button)
    expect(await screen.findByRole('button', { name: 'لغو دعوت پیامکی ثبت نظر' })).toBeVisible()
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/notifications/newsletter/review-invitations', expect.objectContaining({
      method: 'PUT', json: { enabled: true, consentVersion: initial.consentVersion, expectedGeneration: 2, expectedNewsletterGeneration: 5 },
      headers: { 'Idempotency-Key': expect.any(String) },
    }))
  })
  it('allows independent withdrawal while the provider is paused', async () => {
    mocks.request.mockResolvedValueOnce({ data: { ...enabled, enabled: false, available: false, generation: 4 } })
    render(<ReviewInvitationEditor initial={{ ...enabled, available: false }} newsletterGeneration={5} />)
    fireEvent.click(screen.getByRole('button', { name: 'لغو دعوت پیامکی ثبت نظر' }))
    expect(await screen.findByRole('status')).toHaveTextContent('ذخیره شد')
    expect(mocks.request).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ json: { enabled: false, consentVersion: initial.consentVersion } }))
  })
  it('does not report false success or change an idempotency key on an ambiguous retry', async () => {
    mocks.request.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ data: enabled })
    render(<ReviewInvitationEditor initial={initial} newsletterGeneration={5} />)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'ثبت اجازهٔ دعوت پیامکی' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('نتیجهٔ درخواست تأیید نشد')
    fireEvent.click(screen.getByRole('button', { name: 'ارسال دوبارهٔ همان درخواست' }))
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2))
    expect(mocks.request.mock.calls[1]).toEqual(mocks.request.mock.calls[0])
    expect(await screen.findByRole('status')).toHaveTextContent('ذخیره شد')
  })
  it('requires fresh explicit confirmation on a definitive stale consent result', async () => {
    mocks.request.mockRejectedValueOnce(new AuthApiError({ code: 'STALE_VERSION', message: 'stale', statusCode: 409 }))
      .mockResolvedValueOnce({ data: { ...initial, generation: 3 } })
    render(<ReviewInvitationEditor initial={initial} newsletterGeneration={5} />)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'ثبت اجازهٔ دعوت پیامکی' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'دریافت وضعیت تازه' }))
    expect(await screen.findByRole('button', { name: 'ثبت اجازهٔ دعوت پیامکی' })).toBeDisabled()
  })
  it('hides an unavailable and ungranted invitation', () => {
    render(<ReviewInvitationEditor initial={{ ...initial, available: false }} newsletterGeneration={5} />)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })
})
