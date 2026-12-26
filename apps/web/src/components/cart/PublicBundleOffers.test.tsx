import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PublicBundleOffer, PublicBundlePreview } from '@iranyaragh/contracts'
import { AuthApiError } from '../../lib/auth/errors'
import type { AuthenticatedJsonRequest } from '../../state/auth-context'
import { PublicBundleOffers } from './PublicBundleOffers'

const money = (amount: string) => ({ amount, currency: 'IRR' as const })
const offer: PublicBundleOffer = { promotionId: 'test-bundle', promotionVersion: 1, name: 'بستهٔ آزمون',
  components: [{ variantId: 'a', title: 'کالای الف', sku: 'SKU-A', quantity: 1 }, { variantId: 'b', title: 'کالای ب', sku: 'SKU-B', quantity: 1 }] }
const quote: PublicBundlePreview = {
  promotionId: offer.promotionId, promotionVersion: 1, cartVersion: 0, previewKey: 'a'.repeat(64),
  lines: offer.components.map(item => ({ ...item, available: 5, addQuantity: 1, unitPrice: money('20000'), lineTotal: money('20000') })),
  itemSubtotal: money('40000'), previousPayable: money('0'), addedBundleDiscount: money('10000'),
  promotion: { couponCode: null, couponError: null, applied: [], itemDiscount: money('10000'), payable: money('30000') },
}
function setup(items: PublicBundleOffer[] = [offer]) {
  const request = vi.fn().mockResolvedValueOnce({ data: { items } })
  const bound = Object.assign(request, { forCurrentPrincipal: () => request }) as unknown as AuthenticatedJsonRequest
  const reload = vi.fn().mockResolvedValue(undefined)
  render(<PublicBundleOffers request={bound} reload={reload} />)
  return { request, reload }
}

describe('PublicBundleOffers', () => {
  it('does not create a CTA when the authenticated server returns no offers', async () => {
    const { request } = setup([])
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/cart/public-bundles'))
    expect(screen.queryByRole('heading', { name: 'بسته‌های خرید پیشنهادی' })).not.toBeInTheDocument()
  })
  it('shows server prices only after explicit review, retries the identical command on unknown response and reloads the cart', async () => {
    const { request, reload } = setup()
    request.mockResolvedValueOnce({ data: quote }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: { cart: { id: 'c' } } })
    expect(await screen.findByText('بستهٔ آزمون')).toBeVisible()
    expect(screen.queryByText('مبلغ نهایی کالاهای سبد (بدون ارسال)')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'بررسی قیمت و موجودی بستهٔ بستهٔ آزمون' }))
    fireEvent.click(await screen.findByRole('button', { name: 'افزودن همهٔ اقلام بسته به سبد' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('تأیید نشده است')
    expect(screen.getByRole('button', { name: 'بررسی قیمت و موجودی بستهٔ بستهٔ آزمون' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'ارسال دوباره همان درخواست' }))
    expect(await screen.findByRole('status')).toHaveTextContent('همهٔ اقلام بسته به سبد شما اضافه شدند')
    expect(request.mock.calls.at(-1)).toEqual(request.mock.calls.at(-2))
    expect(request.mock.calls.at(-1)?.[1]).toMatchObject({ json: { promotionId: 'test-bundle', expectedVersion: 1, previewKey: quote.previewKey } })
    expect(reload).toHaveBeenCalledOnce()
  })
  it('discards a stale quote and makes the customer review again', async () => {
    const { request, reload } = setup()
    request.mockResolvedValueOnce({ data: quote }).mockRejectedValueOnce(new AuthApiError({ code: 'QUOTE_CHANGED', message: 'changed' }))
    fireEvent.click(await screen.findByRole('button', { name: 'بررسی قیمت و موجودی بستهٔ بستهٔ آزمون' }))
    fireEvent.click(await screen.findByRole('button', { name: 'افزودن همهٔ اقلام بسته به سبد' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('شرایط سبد یا بسته تغییر کرده است')
    expect(screen.queryByRole('button', { name: 'افزودن همهٔ اقلام بسته به سبد' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'بررسی قیمت و موجودی بستهٔ بستهٔ آزمون' })).toBeEnabled()
    expect(reload).not.toHaveBeenCalled()
  })
})

it('requires another explicit review after an unavailable quote', async () => {
  const { request, reload } = setup()
  request.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ data: quote })
  const review = await screen.findByRole('button', { name: /بررسی قیمت و موجودی بستهٔ بستهٔ آزمون/ })
  fireEvent.click(review)
  expect(await screen.findByText(/شرایط این بسته تغییر کرده است/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /افزودن همه/ })).toBeNull()
  fireEvent.click(review)
  expect(await screen.findByRole('button', { name: /افزودن همه/ })).toBeVisible()
  expect(reload).not.toHaveBeenCalled()
})
