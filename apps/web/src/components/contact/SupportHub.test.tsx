import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SupportHub } from './SupportHub'

describe('SupportHub contact fallback', () => {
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
