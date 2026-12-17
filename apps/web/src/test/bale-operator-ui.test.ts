import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/dom'
import { start } from '../../public/bale-operator/panel.js'
import { price, idPath } from '../../public/bale-operator/view.js'
import { client } from '../../public/bale-operator/network.js'
import type { Order, Thread } from '../types/bale-operator'

const base = '/api/v1/bale/operator'
const id = 'o_10'
const now = '2026-01-01T10:00:00Z'
const order: Order = {
  id, orderNumber: 'O-1000', status: 'PAID', paidAt: now, itemCount: 2, shippingMethod: 'پیک',
  shippingMethodCode: 'express', fulfillmentStatus: 'SHIPPED',
  trackingCode: '987', invoiceNumber: 'I-20', invoicePublished: true,
  carrier: 'ارسال داخلی', dispatchedAt: now, refundStatus: null,
  subtotalIrr: '10000', shippingIrr: '5000', discountIrr: '3000', grandTotalIrr: '12000',
  customer: { name: 'مشتری آزمایشی', phone: 'TEL-123' },
  recipient: { name: 'گیرنده آزمایشی', phone: 'TEL-789', address: 'نشانی آزمایشی', postalCode: 'POST-1' },
  items: [{ name: 'ریل', variant: '۴۰ سانتی', quantity: 2, sku: 'R-40', unitPriceIrr: '5000', lineTotalIrr: '10000' }],
}
const thread: Thread = {
  id: 't1', name: 'کاربر آزمایشی', mobile: 'TEST', revision: 'start', peerTyping: true, nextBefore: 'past',
  messages: [{ id: 'm1', createdAt: now, sender: 'CUSTOMER', operatorSlot: null, text: '<img src=x onerror=alert()>' }],
}
function json(data: unknown, status = 200) { return Response.json({ data }, { status }) }
const mock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const root = document.createElement('div')
const reply = { id: 'r1', sender: 'OPERATOR', operatorSlot: 1, text: 'پاسخ من', createdAt: now }
const peer = { ...reply, operatorSlot: 2, id: 'r2', text: 'پاسخ همکار' }
const list = { items: [order], hasMore: true, page: 1 }
const token = 's'.repeat(43)
let changed = false
async function serve(url: string) {
  switch (url.replace(base, '')) {
    case '/session': return json({ token, slot: 1, expiresAt: new Date(Date.now() + 300000).toISOString() })
    case '/orders?page=1': return json(list)
    case '/orders?page=2': return json({ items: [], page: 2, hasMore: false })
    case '/orders/o_10': return json(order)
    case '/support': return json({ threads: [{ id: 't1', latestAt: now, lastSender: 'CUSTOMER', name: thread.name }], nextCursor: null })
    case '/support/t1': return json(changed ? { ...thread, revision: 'later', peerTyping: false, messages: [...thread.messages, peer] } : thread)
    case '/support/t1?before=past': return json({ ...thread, revision: 'history', messages: [{ ...peer, text: 'قدیمی' }], nextBefore: null })
    case '/support/t1/presence': return json({ peerTyping: true })
    case '/support/t1/replies': return json({ message: reply })
    default: throw new Error('Unexpected request')
  }
}
function click(label: string) { fireEvent.click(screen.getByText(label)) }
async function open() {
  await start(root, 'test-ticket')
  click('پیام‌های پشتیبانی')
  fireEvent.click(await screen.findByText('منتظر پاسخ'))
  const area = await screen.findByRole('textbox')
  await waitFor(() => expect(area).toBeEnabled())
  return area as HTMLTextAreaElement
}
function requests(path: string) {
  return mock.mock.calls.filter(([url]) => url.endsWith(path)).map(([, init]) => JSON.parse(String(init.body)))
}

describe('private operator panel', () => {
  beforeEach(() => {
    document.body.append(root)
    changed = false
    mock.mockReset().mockImplementation(serve)
    vi.stubGlobal('fetch', mock)
  })
  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'))
    root.replaceChildren()
    root.remove()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('authenticates once using raw signed launch data, sends no cookies, never puts secrets in URLs', async () => {
    await start(root, 'test-ticket')
    expect(requests('/session')).toEqual([{ initData: 'test-ticket' }])
    expect(mock).toHaveBeenCalledTimes(2)
    for (const [url, options] of mock.mock.calls) {
      expect(url.startsWith(base)).toBe(true)
      expect(url).not.toContain('test-ticket')
      expect(url).not.toContain(token)
      expect(options).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error', mode: 'same-origin' })
    }
    expect(mock.mock.calls[1][1].headers).toHaveProperty('Authorization', 'Bearer ' + token)
    expect(root.innerHTML).not.toContain(token)
    expect(root.innerHTML).not.toContain('test-ticket')
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
    expect(() => idPath('../a?x')).toThrow()
  })
  it('shows an eligible order, totals, variant, recipient and shipping, back and pagination', async () => {
    await start(root, 'test-ticket')
    click('سفارش O-1000')
    await screen.findByText('نشانی آزمایشی')
    for (const label of ['خریدار','مشتری آزمایشی','گیرنده آزمایشی','ارسال داخلی','R-40','۴۰ سانتی','TEL-123','TEL-789','POST-1','I-20','987']) {
      expect(screen.getByText(label)).toBeVisible()
    }
    expect(price('123')).toBe('۱۲۳ ریال')
    expect(price('12000')).toBe('۱٬۲۰۰ تومان')
    expect(() => price('NaN')).toThrow()
    click('→ بازگشت به فهرست')
    fireEvent.click(await screen.findByText('قدیمی‌تر'))
    await screen.findByText(/سفارش پرداخت‌شده‌ای برای نمایش نیست/)
    click('جدیدتر')
    await screen.findByText('سفارش O-1000')
  })
  it('does not expose addresses for pickup or ineligible order contents', async () => {
    await start(root, 'test-ticket')
    mock.mockResolvedValueOnce(json({ ...order, shippingMethodCode: 'pickup', invoicePublished: false }))
    click('سفارش O-1000')
    await screen.findByText('خریدار')
    expect(root.textContent).not.toMatch(/نشانی آزمایشی|I-20|POST-1/)
    click('→ بازگشت به فهرست')
    await screen.findByText('سفارش O-1000')
    mock.mockResolvedValueOnce(json({ ...order, status: 'CANCELLED' }))
    click('سفارش O-1000')
    await screen.findByRole('alert')
    expect(root.textContent).not.toContain('مشتری آزمایشی')
  })
  it('keeps peer typing advisory and permits second operator; history does not advance revision', async () => {
    const area = await open()
    expect(root.querySelector('.log img')).toBeNull()
    await screen.findByText('<img src=x onerror=alert()>')
    await screen.findByText(/اپراتور دوم در حال نوشتن است/)
    click('پیام‌های پیشین')
    await screen.findByText('قدیمی')
    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    expect(requests('/presence')).toEqual([{ typing: true }])
    click('ارسال')
    await screen.findByText('پاسخ من')
    expect(requests('/replies')).toEqual([{ text: 'پاسخ من', expectedRevision: 'start', clientMessageId: expect.any(String) }])
    expect(area.value).toBe('')
  })
  it('preserves draft after conflict, shows the actual response and requires a separate send decision', async () => {
    const area = await open()
    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    changed = true
    mock.mockResolvedValueOnce(json({}, 409))
    click('ارسال')
    await screen.findByText('پاسخ همکار')
    expect(area.value).toBe('پاسخ من')
    expect(requests('/replies')).toHaveLength(1)
    click('بررسی پاسخ جدید')
    expect(requests('/replies')).toHaveLength(1)
    click('ارسال پاسخ تکمیلی')
    await screen.findByText('پاسخ من')
    const sent = requests('/replies')
    expect(sent[1].expectedRevision).toBe('later')
    expect(sent[0].clientMessageId).not.toBe(sent[1].clientMessageId)
  })
  it('does not automatically resend uncertain writes and reuses the same ID on manual retry', async () => {
    const area = await open()
    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    mock.mockRejectedValueOnce(new Error('offline'))
    click('ارسال')
    await screen.findByText(/نتیجه ارسال مشخص نیست/)
    expect(requests('/replies')).toHaveLength(1)
    click('تلاش دوباره')
    await screen.findByText('پاسخ من')
    const sent = requests('/replies')
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual(sent[1])
  })
  it('blocks anonymous access and clears visible data on revocation', async () => {
    mock.mockResolvedValueOnce(json({}, 403))
    await start(root, 'test-ticket')
    expect(mock).toHaveBeenCalledTimes(1)
    await screen.findByText(/دسترسی تأیید نشد/)
    expect(root.textContent).not.toContain('سفارش O-1000')
  })
  it('locks and revokes immediately on pagehide, clearing unsent drafts', async () => {
    const area = await open()
    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    window.dispatchEvent(new Event('pagehide'))
    expect(area.value).toBe('')
    expect(mock.mock.calls.at(-1)?.[1].method).toBe('DELETE')
    expect(root.textContent).not.toMatch(/پاسخ من|کاربر آزمایشی/)
    expect(requests('/replies')).toHaveLength(0)
  })
  it('warns before server TTL then expires access without silent reauthentication', async () => {
    vi.useFakeTimers()
    await start(root, 'test-ticket')
    await vi.advanceTimersByTimeAsync(241000)
    expect(screen.getByText(/کمتر از یک دقیقه/)).toBeVisible()
    await vi.advanceTimersByTimeAsync(60000)
    expect(root.textContent).toContain('زمان دسترسی تمام شد')
    expect(root.textContent).not.toContain('O-1000')
    expect(mock.mock.calls.filter(([, opt]) => opt.method === 'POST')).toHaveLength(1)
  })
  it('honors provider cooldowns and suppresses late responses after the view is closed', async () => {
    const controller = new AbortController()
    const gate = { resumeAt: 0 }
    const send = client(token, controller.signal, () => {}, gate)
    mock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    await expect(send('/support')).rejects.toMatchObject({ status: 429, wait: 60000 })
    await expect(send('/support')).rejects.toMatchObject({ status: 429 })
    expect(mock).toHaveBeenCalledTimes(1)
    controller.abort()
    await expect(send('/support')).rejects.toMatchObject({ status: 401 })
    const next = client(token, new AbortController().signal, () => {}, gate)
    await expect(next('/orders')).rejects.toMatchObject({ status: 429 })
    expect(mock).toHaveBeenCalledTimes(1)
  })
})
