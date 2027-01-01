import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DoorOrderView } from '@iranyaragh/contracts'
import { AuthContext, type AuthContextValue } from '../state/auth-context'
import { AuthApiError } from '../lib/auth/errors'
import { redirectToPaymentGateway } from '../services/commerce/payment'
import { AccountCustomDoorsPage } from './AccountCustomDoorsPage'

vi.mock('../services/commerce/payment', async importOriginal => ({
  ...await importOriginal<typeof import('../services/commerce/payment')>(),
  redirectToPaymentGateway: vi.fn(),
}))

const createdAt = '2026-11-15T10:00:00.000Z'
const quote: DoorOrderView['quote'] = {
  id: 'q2', version: 2, approved: true, createdAt,
  snapshot: { currency: 'IRR', total: '300000', calculatedTotal: '300000', lines: [], reasons: [], adjustments: [], approvalReason: null },
}
const order: DoorOrderView = {
  id: 'door-431', number: 'QA-431', customerId: 'fixture', customerLabel: 'QA', version: 4, commerceVersion: 1,
  createdAt, status: 'AWAITING_DEPOSIT', technicalApproved: true, customerAcceptedQuoteVersion: 2,
  paid: '0', refundableCredit: '0', remaining: '300000', financialStatus: 'UNPAID', payments: [],
  quote, quotes: [quote, { ...quote, version: 1, id: 'q1', snapshot: { ...quote.snapshot, total: '190000' } }],
  items: [{ modelId: 'model', quantity: 1, widthMm: 600, heightMm: 1500, selections: [], notes: '' }],
  records: [], requirements: [], attachments: [], delivery: null,
}
const attempt = { id: 'attempt', status: 'PENDING', amount: '300000', refunded: '0', quoteId: 'q2', referenceId: null, createdAt }
const gateway = {
  provider: 'zarinpal', status: 'PENDING', authority: 'S-fixture', amount: { amount: '300000', currency: 'IRR' },
  redirectUrl: 'https://sandbox.zarinpal.com/pg/StartPay/S-fixture',
}
const api = '/api/v1/custom-door-orders/door-431'
const payLabel = 'پرداخت کامل سفارش'
const button = (name: string) => screen.getByRole('button', { name })
const click = (name: string) => fireEvent.click(button(name))
const reply = (changes: Partial<DoorOrderView> = {}) => ({ data: { order: { ...order, ...changes } } })

function journey(request: ReturnType<typeof vi.fn>, initial = '/account/custom-doors/door-431', identity = 1) {
  const auth = {
    identityVersion: identity, restored: true,
    state: { phase: identity ? 'authenticated' : 'closed' },
    request: { forCurrentPrincipal: () => request },
  } as unknown as AuthContextValue
  return (
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/account/custom-doors/:id" element={<AccountCustomDoorsPage />} />
          <Route path="/account/custom-doors" element={<AccountCustomDoorsPage />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('custom door payment and authenticated browser return', () => {
  it('does not trust callback parameters or load any order without a customer session', () => {
    const request = vi.fn()
    render(journey(request, '/account/custom-doors/door-431?Status=OK', 0))
    expect(button('ورود / ثبت‌نام')).toBeEnabled()
    expect(request).not.toHaveBeenCalled()
    expect(screen.queryByText(order.number)).toBeNull()
  })

  it('reads only the returned order, blocks another payment while pending and reconciles by GET', async () => {
    const request = vi.fn().mockResolvedValueOnce(reply({ payments: [attempt] })).mockResolvedValueOnce(reply({
      payments: [{ ...attempt, status: 'PAID', referenceId: 'receipt-fixture' }],
      remaining: '0', paid: '300000', financialStatus: 'SETTLED', status: 'DEPOSIT_PAID',
    }))
    render(journey(request, '/account/custom-doors/door-431?Status=OK&order=other'))
    expect(await screen.findByText(/یک تلاش پرداخت هنوز باز/)).toBeVisible()
    expect(button(payLabel)).toBeDisabled()
    expect(button('تأیید لغو سفارش')).toBeDisabled()
    click(payLabel)
    click('دریافت آخرین وضعیت')
    expect(await screen.findByText(/receipt-fixture/)).toBeVisible()
    expect(screen.queryByRole('button', { name: payLabel })).toBeNull()
    expect(screen.queryByRole('note')).toBeNull()
    expect(request.mock.calls).toEqual([[api], [api]])
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
  })

  it('requires acceptance of the current quote and charges the remaining balance only once', async () => {
    const partial = { paid: '50000', remaining: '250000', financialStatus: 'PARTIAL' as const }
    const request = vi.fn()
      .mockResolvedValueOnce(reply({ ...partial, customerAcceptedQuoteVersion: 1 }))
      .mockResolvedValueOnce(reply(partial))
      .mockResolvedValueOnce({ data: { payment: { ...gateway, amount: { currency: 'IRR', amount: '250000' } } } })
    render(journey(request))
    await screen.findByText(order.number)
    expect(screen.queryByRole('button', { name: payLabel })).toBeNull()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    expect(screen.queryByRole('button', { name: /تأیید مشخصات و قیمت/ })).toBeNull()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2' } })
    click('تأیید مشخصات و قیمت نسخه 2')
    await screen.findByRole('button', { name: payLabel })
    expect(request).toHaveBeenNthCalledWith(2, api + '/accept', {
      method: 'POST', json: { expectedVersion: 4 }, headers: { 'Idempotency-Key': expect.stringMatching(/^door-/) },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    expect(screen.getByText('۱۹۰٬۰۰۰ ریال')).toBeVisible()
    click(payLabel)
    click(payLabel)
    await waitFor(() => expect(redirectToPaymentGateway).toHaveBeenCalledWith(gateway.redirectUrl))
    expect(redirectToPaymentGateway).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(3)
    expect(request).toHaveBeenNthCalledWith(3, api + '/payment', {
      method: 'POST', headers: { 'Idempotency-Key': expect.stringMatching(/^door-/) },
    })
    expect(request.mock.calls[1][1].headers).not.toEqual(request.mock.calls[2][1].headers)
  })

  it.each([
    { ...gateway, amount: { currency: 'IRR', amount: '300001' } },
    { ...gateway, redirectUrl: 'https://untrusted.invalid/pg/StartPay/S-fixture' },
  ])('blocks mismatched initiation and retries only with the original key', async payment => {
    const request = vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce({ data: { payment } })
      .mockResolvedValueOnce({ data: { payment: gateway } })
    render(journey(request))
    await screen.findByText(order.number)
    click(payLabel)
    expect(await screen.findByRole('alert')).toHaveTextContent('تکرار با همان کلید')
    expect(button(payLabel)).toBeDisabled()
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
    click('تلاش دوباره با همان درخواست')
    await waitFor(() => expect(redirectToPaymentGateway).toHaveBeenCalledOnce())
    expect(request.mock.calls[2]).toEqual(request.mock.calls[1])
  })

  it('ignores a late provider response after the active customer changes', async () => {
    let complete!: (value: unknown) => void
    const pending = new Promise(resolve => { complete = resolve })
    const request = vi.fn().mockResolvedValueOnce(reply()).mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new AuthApiError({ code: 'NOT_FOUND', statusCode: 404, message: 'Missing' }))
    const view = render(journey(request))
    await screen.findByText(order.number)
    click(payLabel)
    view.rerender(journey(request, '/account/custom-doors/door-431', 2))
    expect(await screen.findByRole('alert')).toHaveTextContent('سفارش در دسترس نیست')
    await act(async () => complete({ data: { payment: gateway } }))
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
    expect(screen.queryByText(order.number)).toBeNull()
  })

  it('cancels an unpaid order by version and removes payment actions after confirmation', async () => {
    const request = vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply({ status: 'CANCELLED' }))
    render(journey(request))
    await screen.findByText(order.number)
    fireEvent.click(screen.getByText('درخواست لغو سفارش'))
    click('تأیید لغو سفارش')
    await waitFor(() => expect(screen.queryByRole('button', { name: payLabel })).toBeNull())
    expect(request).toHaveBeenLastCalledWith(api + '/cancel', expect.objectContaining({
      method: 'POST', json: expect.objectContaining({ expectedVersion: order.version, status: 'CANCELLED' }),
    }))
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
  })
})

describe('customer door order navigation and quote review', () => {
  it('returns from a paginated order list to the matching order without initiating payment', async () => {
    const page = { data: { items: [order], count: 21 } }
    const request = vi.fn().mockResolvedValueOnce(page)
      .mockResolvedValueOnce({ data: { items: [{ ...order, id: 'door-432', number: 'QA-432' }], count: 21 } })
      .mockResolvedValueOnce(page).mockResolvedValueOnce(reply())
    render(journey(request, '/account/custom-doors'))
    await screen.findByText(order.number)
    expect(button('قبلی')).toBeDisabled()
    click('بعدی')
    await screen.findByText('QA-432')
    expect(button('بعدی')).toBeDisabled()
    click('قبلی')
    fireEvent.click(await screen.findByText(order.number))
    expect(await screen.findByRole('button', { name: payLabel })).toBeEnabled()
    expect(request.mock.calls).toEqual([
      ['/api/v1/custom-door-orders?offset=0&limit=20'],
      ['/api/v1/custom-door-orders?offset=20&limit=20'],
      ['/api/v1/custom-door-orders?offset=0&limit=20'],
      [api],
    ])
  })

  it('keeps the same draft revision across an uncertain save and requires a quote before payment', async () => {
    const catalog = {
      models: [{ id: 'model', title: 'مدل نمونه', configuration: {
        slots: [{ key: 'panel', title: 'نوع پنل', required: true, materialIds: ['panel-2'] }],
      } }],
      materials: [{ id: 'panel-2', title: 'پنل دوم' }, { id: 'excluded', title: 'پنل نامعتبر' }],
    }
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: catalog })))
    vi.stubGlobal('fetch', fetch)
    const draft = {
      status: 'DRAFT' as const, customerAcceptedQuoteVersion: null, quote: { ...quote, approved: false },
      financialStatus: 'UNPRICED' as const, remaining: null,
    }
    const revised = { ...draft, version: order.version + 1 }
    const request = vi.fn().mockResolvedValueOnce(reply(draft))
      .mockRejectedValueOnce(new Error('simulated lost draft response'))
      .mockResolvedValueOnce(reply(revised))
      .mockResolvedValueOnce(reply({ ...revised, status: 'PENDING_QUOTE_APPROVAL' }))
    render(journey(request))
    await screen.findByText(order.number)
    click('ویرایش مشخصات')
    await screen.findByText('مدل نمونه')
    expect(fetch).toHaveBeenCalledWith('/api/v1/custom-doors/catalog', expect.objectContaining({ method: 'GET' }))
    expect(screen.queryByText('پنل نامعتبر')).toBeNull()
    expect(button('ارسال نهایی پیش‌نویس')).toBeDisabled()
    fireEvent.change(screen.getByLabelText('تعداد'), { target: { value: '۲' } })
    fireEvent.change(screen.getByLabelText('عرض (میلی‌متر)'), { target: { value: '٨٠٠' } })
    fireEvent.change(screen.getByLabelText('توضیحات'), { target: { value: 'fixture' } })
    fireEvent.change(screen.getByLabelText(/نوع پنل/), { target: { value: 'panel-2' } })
    click('تکثیر')
    expect(screen.getAllByLabelText('تعداد')).toHaveLength(2)
    fireEvent.click(screen.getAllByRole('button', { name: 'حذف این ردیف' })[1])
    click('ذخیره پیش‌نویس')
    const retry = await screen.findByRole('button', { name: 'تلاش دوباره با همان درخواست' })
    expect(screen.getByLabelText('تعداد')).toBeDisabled()
    expect(request.mock.calls[1]).toEqual([api + '/draft', {
      method: 'PUT', headers: { 'Idempotency-Key': expect.stringMatching(/^door-edit-/) },
      json: { expectedVersion: 4, items: [{
        ...order.items[0], quantity: 2, widthMm: 800, notes: 'fixture', selections: [{ slot: 'panel', materialId: 'panel-2' }],
      }] },
    }])
    fireEvent.click(retry)
    await waitFor(() => expect(button('ارسال نهایی پیش‌نویس')).toBeEnabled())
    expect(request.mock.calls[2]).toEqual(request.mock.calls[1])
    click('ارسال نهایی پیش‌نویس')
    expect(await screen.findByText('در انتظار تأیید قیمت')).toBeVisible()
    expect(request).toHaveBeenLastCalledWith(api + '/submit', expect.objectContaining({ json: { expectedVersion: 5 } }))
    expect(screen.queryByRole('button', { name: payLabel })).toBeNull()
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
  })

  it('re-reads the same private order after a reference upload and refuses an expired download', async () => {
    const attachment = { id: 'file-1', filename: 'quote.pdf', bytes: 7, mime: 'application/pdf' }
    const request = Object.assign(vi.fn().mockResolvedValueOnce(reply()).mockResolvedValueOnce({ data: { attachment } })
      .mockResolvedValueOnce(reply({ attachments: [attachment], payments: [attempt] })), {
      response: vi.fn().mockRejectedValue(new AuthApiError({ code: 'NOT_FOUND', statusCode: 404, message: 'Expired' })),
    })
    render(journey(request))
    const input = await screen.findByLabelText('افزودن فایل مرجع خصوصی')
    const file = new File(['fixture'], attachment.filename, { type: attachment.mime })
    fireEvent.change(input, { target: { files: [file] } })
    const download = await screen.findByRole('button', { name: /quote.pdf/ })
    expect(request.mock.calls[1]).toEqual([api + '/files', { method: 'POST', formData: expect.any(FormData), timeoutMs: 45000 }])
    expect(request.mock.calls[1][1].formData.get('file')).toBe(file)
    expect(request.mock.calls[2]).toEqual([api])
    expect(button(payLabel)).toBeDisabled()
    fireEvent.click(download)
    expect(await screen.findByRole('alert')).toHaveTextContent('سفارش در دسترس نیست')
    expect(request.response).toHaveBeenCalledWith(api + '/files/file-1')
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
  })

  it('keeps the order in review when asking for clarification or printing a proforma', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const message = 'آیا قیمت نهایی تغییر کرده است؟'
    const request = vi.fn().mockResolvedValueOnce(reply())
      .mockResolvedValueOnce(reply({ records: [{ id: 'msg-1', message, createdAt, action: 'MESSAGE' }] }))
    render(journey(request))
    await screen.findByText(order.number)
    click('چاپ / ذخیره پیش‌فاکتور و رسیدها')
    expect(print).toHaveBeenCalledOnce()
    expect(screen.getByRole('note')).toHaveTextContent('پرداخت نشده')
    const field = screen.getByLabelText('ارسال اطلاعات تکمیلی')
    fireEvent.change(field, { target: { value: message } })
    click('ارسال پیام')
    await waitFor(() => expect(field).toHaveValue(''))
    expect(screen.getByText(message)).toBeVisible()
    expect(request).toHaveBeenLastCalledWith(api + '/messages', expect.objectContaining({ method: 'POST', json: { message } }))
    expect(redirectToPaymentGateway).not.toHaveBeenCalled()
  })
})
