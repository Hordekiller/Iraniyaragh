import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { NewsletterStatus } from './NewsletterStatus'

describe('NewsletterStatus', () => {
  it('hides unavailable subscriptions without collecting contact details or promising a discount', () => {
    localStorage.clear()
    localStorage.setItem('iranyaragh.newsletter.subscriptions.v1', '[{"contact":"test@example.com"}]')
    render(<NewsletterStatus />)

    expect(screen.queryByRole('region', { name: /خبرنامه/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/خبرنامه هنوز فعال نیست/)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /دریافت کد|عضویت/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/برای شما ارسال شد/)).not.toBeInTheDocument()
    expect(localStorage.getItem('iranyaragh.newsletter.subscriptions.v1')).toBeNull()
    expect(localStorage.length).toBe(0)
  })
})

import { fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AuthContext, type AuthContextValue } from '../../state/auth-context'
import { jsonRequest } from '../../lib/auth/request'

vi.mock('../../lib/auth/request', () => ({ jsonRequest: vi.fn() }))
function publicNewsletter(phase: 'idle' | 'authenticated' = 'idle') {
  const open = vi.fn()
  const auth = { open, state: { phase }, restored: true } as unknown as AuthContextValue
  render(<MemoryRouter><AuthContext.Provider value={auth}><NewsletterStatus /></AuthContext.Provider></MemoryRouter>)
  return open
}

describe('live newsletter readiness', () => {
  it('shows login only when a real channel is available and never collects anonymous contact data', async () => {
    vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { channels: { sms: true, email: false }, consentVersion: 'v1' } })
    const open = publicNewsletter()
    const button = await screen.findByRole('button', { name: 'ورود برای عضویت' })
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(vi.mocked(jsonRequest)).toHaveBeenCalledWith('/api/v1/notifications/newsletter/status', expect.objectContaining({ credentials: 'omit' }))
    fireEvent.click(button)
    expect(open).toHaveBeenCalledOnce()
  })
  it('directs authenticated customers to their real preferences', async () => {
    vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { channels: { sms: true, email: false }, consentVersion: 'v1' } })
    publicNewsletter('authenticated')
    expect(await screen.findByRole('link', { name: 'مدیریت یا لغو عضویت خبرنامه' })).toHaveAttribute('href', '/account/notifications')
  })
  it('hides the public panel for authenticated customers when every provider is disabled', async () => {
    vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { channels: { sms: false, email: false }, consentVersion: 'v1' } })
    await act(async () => { publicNewsletter('authenticated') })
    expect(screen.queryByRole('region', { name: /خبرنامه/ })).not.toBeInTheDocument()
  })
  it('does not display an enrollment action when the service is unavailable or unconfirmed', async () => {
    vi.mocked(jsonRequest).mockRejectedValueOnce(new Error('offline'))
    await act(async () => { publicNewsletter() })
    expect(screen.queryByRole('region', { name: /خبرنامه/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /عضویت/ })).not.toBeInTheDocument()
  })
})

describe('SMS-only public readiness', () => {
  it('does not offer enrollment on an email-only legacy response', async () => {
    vi.mocked(jsonRequest).mockResolvedValueOnce({ data: { channels: { sms: false, email: true }, consentVersion: 'v1' } })
    await act(async () => { publicNewsletter() })
    expect(screen.queryByRole('region', { name: /خبرنامه/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /عضویت/ })).not.toBeInTheDocument()
  })
  it('ignores a response arriving after the readiness panel has unmounted', async () => {
    let resolve: (response: unknown) => void = () => {}
    vi.mocked(jsonRequest).mockReturnValueOnce(new Promise(done => { resolve = done }) as never)
    const open = vi.fn()
    const auth = { open, state: { phase: 'idle' }, restored: true } as unknown as AuthContextValue
    const panel = render(<MemoryRouter><AuthContext.Provider value={auth}><NewsletterStatus /></AuthContext.Provider></MemoryRouter>)
    expect(screen.queryByRole('region', { name: /خبرنامه/ })).not.toBeInTheDocument()
    panel.unmount()
    await act(async () => resolve({ data: { channels: { sms: true, email: false }, consentVersion: 'v1' } }))
    expect(screen.queryByRole('button', { name: /عضویت/ })).not.toBeInTheDocument()
    expect(open).not.toHaveBeenCalled()
  })
})
