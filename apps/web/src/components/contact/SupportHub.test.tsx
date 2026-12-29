import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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
