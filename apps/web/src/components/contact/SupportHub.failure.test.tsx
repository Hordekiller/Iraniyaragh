import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { SupportHub } from './SupportHub'

vi.mock('../../lib/help-search', () => { throw new Error('chunk unavailable') })

it('offers the full help page if the lazy search module cannot load', async () => {
  render(<SupportHub chatStatus="unavailable" close={vi.fn()} panel={null} channels={null} />)
  fireEvent.click(screen.getByRole('button', { name: 'راهنما' }))
  expect(await screen.findByText(/فهرست بارگیری نشد/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'مرکز راهنمای مشتری' })).toHaveAttribute('href', '/help')
})
