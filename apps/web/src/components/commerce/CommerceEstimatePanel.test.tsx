import { fireEvent, render, screen } from '@testing-library/react'
import type { CommerceEstimateLine, ShippingEstimate } from '@iranyaragh/contracts'
import { describe, expect, it, vi } from 'vitest'
import { DeliveryEstimate, QuantityPricing } from './CommerceEstimatePanel'
import type { useCommerceEstimate } from './useCommerceEstimate'

const money = (amount: string) => ({ amount, currency: 'IRR' as const })
const province = { id: 'alborz', name: 'البرز', code: 'ALB', cities: [{ id: 'karaj', name: 'کرج', county: 'کرج' }] }
const target = { version: 8, provinceId: province.id, cityId: 'karaj' }

function estimate(shipping: ShippingEstimate, destination?: typeof target): ReturnType<typeof useCommerceEstimate> {
  return {
    geography: { version: 8, provinces: [province] }, geographyFailed: false, failed: false, pending: false,
    selectDestination: vi.fn(), retry: vi.fn(), retryGeography: vi.fn(), destination,
    value: { lines: [], shipping, promotion: { couponCode: null, couponError: null, applied: [], itemDiscount: money('0'), payable: money('0') } },
  }
}

describe('delivery estimate panel', () => {
  it('asks for an explicit city and passes IDs and the reference revision', () => {
    const state = estimate({ state: 'CHOOSE_DESTINATION' })
    render(<DeliveryEstimate estimate={state} />)
    expect(screen.queryByText(/ارسال رایگان با/u)).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'شهر مقصد ارسال' })).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: 'استان مقصد ارسال' }), { target: { value: 'alborz' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'شهر مقصد ارسال' }), { target: { value: 'karaj' } })
    expect(state.selectDestination).toHaveBeenCalledWith(target)
  })

  it('uses server progress and stops claiming eligibility after a change in destination', () => {
    const { rerender } = render(<DeliveryEstimate estimate={estimate({
      state: 'PROGRESS', methodTitle: 'پست', remainingAmount: money('10500'), remainingQuantity: 2, progress: 60,
    }, target)} />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '60')
    expect(screen.getByText(/تا حداقل مبلغ/u)).toHaveTextContent('۱٬۰۵۰ تومان')
    expect(screen.getByText(/کالای مشمول تا حداقل تعداد/u)).toHaveTextContent('۲')
    rerender(<DeliveryEstimate estimate={estimate({ state: 'UNAVAILABLE' }, target)} />)
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText(/مشمول ارسال رایگان نیست/u)).toBeVisible()
  })
})

describe('quantity price panel', () => {
  it('only offers returned price points and lets customers select a real threshold', () => {
    const choose = vi.fn()
    const { rerender } = render(<QuantityPricing choose={choose} />)
    expect(screen.queryByRole('heading', { name: 'تخفیف پلکانی' })).not.toBeInTheDocument()
    const line: CommerceEstimateLine = {
      variantId: 'sku-1', quantity: 1, publicUnitPrice: money('20000'), current: null,
      tiers: [{ quantity: 3, lineTotal: money('45000'), unitPrice: money('15000'), tierSaving: money('15000'),
        tradeSaving: money('15000'), trade: true }],
    }
    rerender(<QuantityPricing line={line} choose={choose} />)
    expect(screen.getByRole('heading', { name: 'تخفیف پلکانی' })).toBeVisible()
    expect(screen.getByText(/عدد تا پلهٔ بعدی/u)).toHaveTextContent('۲')
    fireEvent.click(screen.getByRole('button', { name: /۳ عدد · همکاری/u }))
    expect(choose).toHaveBeenCalledOnce()
    expect(choose).toHaveBeenCalledWith(3)
  })
})
