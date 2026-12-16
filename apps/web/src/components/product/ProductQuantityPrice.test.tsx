import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CommerceEstimateLine, Money } from '@iranyaragh/contracts'
import { ProductQuantityPrice } from './ProductQuantityPrice'

const money = (amount: string): Money => ({ amount, currency: 'IRR' })
const priced: CommerceEstimateLine = {
  variantId: 'variant', quantity: 230, publicUnitPrice: money('100000'),
  current: { quantity: 230, lineTotal: money('21160000'), unitPrice: money('92000'),
    tierSaving: money('1840000'), tradeSaving: money('0'), trade: false },
  tiers: [],
}
const common = { fallback: money('100000'), startingAt: false, failed: false, retry: vi.fn() }

describe('sticky product quantity price', () => {
  it('renders the server unit price and total after the threshold and drops a stale quote during recalculation', () => {
    const { rerender } = render(<ProductQuantityPrice {...common} line={priced} quantity={230} pending={false} />)
    expect(screen.getByText('۹٬۲۰۰ تومان')).toBeVisible()
    expect(screen.getByText('جمع ۲۳۰ عدد: ۲٬۱۱۶٬۰۰۰ تومان')).toBeVisible()
    expect(screen.getByText('تخفیف پلکانی فعال')).toBeVisible()
    rerender(<ProductQuantityPrice {...common} quantity={229} pending />)
    expect(screen.queryByText(/۲٬۱۱۶٬۰۰۰/u)).not.toBeInTheDocument()
    expect(screen.queryByText('تخفیف پلکانی فعال')).not.toBeInTheDocument()
    expect(screen.getByText('در حال بررسی قیمت این تعداد…')).toBeVisible()
  })

  it('uses the ordinary quote below the threshold and does not invent a rounded unit price for a mixed discount', () => {
    const { rerender } = render(<ProductQuantityPrice {...common}
      line={{ ...priced, quantity: 229, current: null }} quantity={229} pending={false} />)
    expect(screen.getByText('جمع ۲۲۹ عدد: ۲٬۲۹۰٬۰۰۰ تومان')).toBeVisible()
    rerender(<ProductQuantityPrice {...common}
      line={{ ...priced, current: { ...priced.current!, unitPrice: null } }} quantity={230} pending={false} />)
    expect(screen.getByText('وابسته به تعداد')).toBeVisible()
    expect(screen.getByText('جمع ۲۳۰ عدد: ۲٬۱۱۶٬۰۰۰ تومان')).toBeVisible()
  })
})
