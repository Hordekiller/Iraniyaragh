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
