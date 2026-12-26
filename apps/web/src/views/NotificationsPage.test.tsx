import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsPage } from './NotificationsPage'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  open: vi.fn(),
  phase: 'authenticated',
}))

vi.mock('../state/auth-context', () => ({
  useAuth: () => ({
    request: Object.assign(mocks.request, { forCurrentPrincipal: () => mocks.request }),
    open: mocks.open,
    restored: true,
    state: { phase: mocks.phase, restoring: false },
    identityVersion: 1,
  }),
}))
vi.mock('../components/account/AccountNavigation', () => ({
  AccountNavigation: () => <nav aria-label="Account" />,
  SessionRestoring: () => <p>Restoring</p>,
}))
vi.mock('../components/notifications/CommerceAlertControls', () => ({ CartReminderControls: () => <div>Cart preferences</div> }))
vi.mock('../components/notifications/InboxCampaignConsent', () => ({ InboxCampaignConsent: () => <div>Inbox preferences</div> }))

describe('NotificationsPage newsletter account entry', () => {
  beforeEach(() => {
    mocks.phase = 'authenticated'
    mocks.request.mockReset().mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === '/api/v1/notifications/me')
        return { data: { items: [], nextCursor: null, unreadCount: 0 } }
      if (path === '/api/v1/notifications/newsletter/me')
        return { data: { consentVersion: 'v1', channels: {
          sms: { available: false, verified: true, enabled: options?.method !== 'PUT', generation: options?.method === 'PUT' ? 2 : 1 },
          email: { available: false, verified: false, enabled: false, generation: 0 },
        } } }
      throw new Error('Unexpected account request')
    })
  })

  it('allows a signed-in customer to withdraw SMS membership even if the provider is disabled', async () => {
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    const withdraw = await screen.findByRole('button', { name: 'لغو عضویت پیامک' })
    fireEvent.click(withdraw)
    expect(await screen.findByText('لغو عضویت شما ثبت شد.')).toBeVisible()
    expect(mocks.request).toHaveBeenCalledWith('/api/v1/notifications/newsletter/me',
      expect.objectContaining({ method: 'PUT', json: { channel: 'SMS', enabled: false, consentVersion: 'v1' } }))
  })

  it('does not access membership or notifications before authentication', () => {
    mocks.phase = 'anonymous'
    render(<MemoryRouter><NotificationsPage /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'برای مشاهدهٔ اعلان‌ها وارد شوید' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'لغو عضویت پیامک' })).not.toBeInTheDocument()
    expect(mocks.request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'ورود' }))
    expect(mocks.open).toHaveBeenCalledOnce()
  })
})
