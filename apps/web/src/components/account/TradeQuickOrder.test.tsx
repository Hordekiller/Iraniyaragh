import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { TradeQuickOrderPreview } from '@iranyaragh/contracts'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'
import { TradeQuickOrder } from './TradeQuickOrder'

const money = (amount: string) => ({ amount, currency: 'IRR' as const })
const valid: TradeQuickOrderPreview = {
  previewKey: 'a'.repeat(64), cartPayable: money('25000'), itemSubtotal: money('30000'),
  lines: [{ sku: 'SKU-1', quantity: 2, available: 5, status: 'READY', unitPrice: money('15000'), projectedLineTotal: money('25000') }],
}

function renderScreen() {
  const request = vi.fn()
  const api = Object.assign(request, { forCurrentPrincipal: () => request }) as unknown as AuthenticatedJsonRequest
  render(<MemoryRouter><TradeQuickOrder request={api} /></MemoryRouter>)
  return request
}

describe('trade quick order', () => {
  it('parses local digits and blocks adding incomplete baskets with a clear error on the affected line', async () => {
    const request = renderScreen()
    request.mockResolvedValueOnce({ data: { ...valid, previewKey: null, lines: [{ ...valid.lines[0], status: 'SKU_UNAVAILABLE', available: null }] } })
    fireEvent.change(screen.getByLabelText('کد کالا و تعداد'), { target: { value: 'SKU-1 ۲' } })
    fireEvent.click(screen.getByRole('button', { name: 'بررسی قیمت و موجودی' }))
    expect(await screen.findByText('کد نامعتبر یا غیرقابل فروش')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'افزودن همه به سبد' })).not.toBeInTheDocument()
    expect(request).toHaveBeenCalledWith('/api/v1/cart/trade-quick-order/preview', {
      method: 'POST', json: { lines: [{ sku: 'SKU-1', quantity: 2 }] },
    })
  })

  it('retries the identical add command after an uncertain response', async () => {
    const request = renderScreen()
    request.mockResolvedValueOnce({ data: valid }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { cart: { id: 'test-cart' } } })
    fireEvent.change(screen.getByLabelText('کد کالا و تعداد'), { target: { value: 'SKU-1 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'بررسی قیمت و موجودی' }))
    fireEvent.click(await screen.findByRole('button', { name: 'افزودن همه به سبد' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تأیید نشده است')
    expect(screen.getByLabelText('کد کالا و تعداد')).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'ارسال دوباره همان درخواست' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('همهٔ اقلام به سبد افزوده شدند'))
    expect(request.mock.calls.at(-1)).toEqual(request.mock.calls.at(-2))
  })
})
