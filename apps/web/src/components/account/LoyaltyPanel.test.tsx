import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LoyaltyPanel } from './LoyaltyPanel'

const { request, scoped } = vi.hoisted(() => {
  const scoped = vi.fn()
  return { scoped, request: { forCurrentPrincipal: () => scoped } }
})
vi.mock('../../state/auth-context', () => ({ useAuth: () => ({ request }) }))

it.each([null, { label: 'آزمایشی', revision: 'fixture' }])('shows display-only levels only after loading an approved private view %j', async displayTier => {
  scoped.mockResolvedValueOnce({ data: { rules: {}, recent: [], balance: '15', displayTier } })
  render(<LoyaltyPanel />)
  expect(screen.queryByText('آزمایشی')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /مشاهده امتیازها/ }))
  expect(await screen.findByText(/ماندهٔ امتیاز/)).toBeVisible()
  expect(scoped).toHaveBeenCalledWith('/api/v1/loyalty/me', expect.objectContaining({ credentials: 'include' }))
  expect(Boolean(screen.queryByText('آزمایشی'))).toBe(Boolean(displayTier))
})

it('reviews eligible options only for the selected shipping quote and can opt out', async () => {
  const { RedemptionOptions } = await import('./RedemptionOptions')
  const option = { key: 'a'.repeat(64), points: '12', discountIrr: '9000', payableIrr: '141005', version: 1, percent: 10 }
  scoped.mockResolvedValueOnce({ data: { options: [option] } })
  const choose = vi.fn()
  render(<RedemptionOptions quoteId="quote-1" selected={option.key} onSelect={choose} />)
  expect(await screen.findByRole('radio', { name: /۱۲ امتیاز/ })).toBeChecked()
  fireEvent.click(screen.getByRole('radio', { name: /بدون استفاده/ }))
  expect(choose).toHaveBeenCalledWith()
  expect(scoped).toHaveBeenCalledWith('/api/v1/loyalty/me/redemption?quoteId=quote-1', { credentials: 'same-origin' })
})

it('keeps cart offers read-only and hides them on failure', async () => {
  const { RedemptionOptions } = await import('./RedemptionOptions')
  scoped.mockResolvedValueOnce({ data: { options: [{ key: 'k', points: '12', discountIrr: '9000', percent: 10 }] } })
  const view = render(<RedemptionOptions />)
  expect(await screen.findByText(/برآورد سبد فعلی/)).toBeVisible()
  expect(screen.queryByRole('radio')).toBeNull()
  view.unmount()
  scoped.mockRejectedValueOnce(new Error('unavailable'))
  render(<RedemptionOptions />)
  expect(screen.queryByText(/برآورد سبد فعلی/)).toBeNull()
})
