import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import PrivateRoutes from './PrivateRoutes'

// Test the lazy router boundary separately from each authenticated page. Distinct
// sentinels catch accidental aliasing of a result URL to a transaction screen.
vi.mock('../../views/PaymentPage', () => ({
  PaymentPage: ({ returnMode, androidReturnEnabled }: { returnMode?: boolean; androidReturnEnabled?: boolean }) =>
    <p>{returnMode ? (androidReturnEnabled ? 'result-app' : 'result-web') : 'initiate'}</p>,
}))
vi.mock('../../views/PaymentReturnPage', () => ({ PaymentReturnPage: () => <p>unverified</p> }))
vi.mock('../../views/AccountCustomDoorsPage', () => ({ AccountCustomDoorsPage: () => <p>doors</p> }))
vi.mock('../../views/OrderDetailPage', () => ({ OrderDetailPage: () => <p>order</p> }))
vi.mock('../../views/OrdersPage', () => ({ OrdersPage: () => <p>orders</p> }))
vi.mock('../../views/CheckoutPage', () => ({ CheckoutPage: () => <p>checkout</p> }))
vi.mock('../../views/CartPage', () => ({ CartPage: () => <p>cart</p> }))
vi.mock('../../views/AccountInvoicesPage', () => ({ AccountInvoicesPage: () => <p>invoices</p> }))
vi.mock('../../views/NotFoundPage', () => ({ NotFoundPage: () => <p>unknown</p> }))

it.each([
  ['/payment/o1', 'initiate'], ['/payment/o1/result?Status=OK', 'result-app'],
  ['/payment-return?Status=OK', 'unverified'], ['/orders/o1', 'order'], ['/orders', 'orders'],
  ['/payment/o1/result/extra', 'unknown'], ['/account/custom-doors', 'doors'],
  ['/cart', 'cart'], ['/checkout', 'checkout'], ['/account/invoices', 'invoices'],
  ['/account/invoices/i1', 'invoices'],
])('routes %s without injecting a door payment link', async (path, view) => {
  render(<MemoryRouter initialEntries={[path]}><PrivateRoutes androidReturnEnabled /></MemoryRouter>)
  expect(await screen.findByText(view)).toBeInTheDocument()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})

it('keeps the web-only result when the rollout is off', async () => {
  render(<MemoryRouter initialEntries={['/payment/o1/result']}><PrivateRoutes /></MemoryRouter>)
  expect(await screen.findByText('result-web')).toBeInTheDocument()
})
