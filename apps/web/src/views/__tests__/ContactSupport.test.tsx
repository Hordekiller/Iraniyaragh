import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { ContactPage } from '../StoreInfoPages'

it('routes payment and return questions to existing guidance without suggesting another charge', () => {
  render(<MemoryRouter><ContactPage /></MemoryRouter>)
  expect(screen.getByRole('link', { name: 'راهنمای بررسی پرداخت' })).toHaveAttribute('href', '/help/payment')
  expect(screen.getByRole('link', { name: 'راهنمای مرجوعی کالا' })).toHaveAttribute('href', '/help/returns-support')
  expect(screen.getAllByRole('link', { name: 'سفارش‌های من' })).toHaveLength(2)
  expect(screen.getByText(/دوباره پرداخت نکنید/)).toBeInTheDocument()
  expect(screen.getByText(/کد ورود پیامکی را در اختیار دیگران قرار ندهید/)).toBeInTheDocument()
})
