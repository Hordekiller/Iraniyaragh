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
const generation = '00000000-0000-4000-8000-000000000001'
const newGeneration = '00000000-0000-4000-8000-000000000002'
const thread: Thread = {
  id: 't1', name: 'کاربر آزمایشی', mobile: 'TEST', generation, revision: 'start', peerTyping: true, nextBefore: 'past',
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
  it('retries a failed page only on request and resets the orders tab to page one', async () => {
    await start(root, 'test-ticket')
    mock.mockRejectedValueOnce(new Error('offline'))
    click('قدیمی‌تر')
    await screen.findByRole('alert')
    expect(mock.mock.calls.map(([url]) => url)).toEqual([
      base + '/session', base + '/orders?page=1', base + '/orders?page=2',
    ])
    expect(root.textContent).not.toContain('O-1000')
    click('تلاش دوباره')
    await screen.findByText(/سفارش پرداخت‌شده‌ای برای نمایش نیست/)
    expect(mock.mock.calls.at(-1)?.[0]).toBe(base + '/orders?page=2')
    click('سفارش‌های پرداخت‌شده')
    await screen.findByText('سفارش O-1000')
    expect(mock.mock.calls.at(-1)?.[0]).toBe(base + '/orders?page=1')
    expect(mock.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1)
  })
  it('locks and revokes once when the private view cannot render during navigation', async () => {
    await start(root, 'test-ticket')
    const next = screen.getByText('قدیمی‌تر')
    const main = screen.getByRole('main')
    const render = vi.spyOn(main, 'replaceChildren').mockImplementationOnce(() => {
      throw new Error('render failed')
    })
    try {
      fireEvent.click(next)
      await screen.findByText(/پنل نمایش داده نشد/)
      expect(root.textContent).not.toContain('O-1000')
      fireEvent.click(next)
      expect(mock.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'DELETE'])
    } finally {
      render.mockRestore()
    }
  })
  it('rejects a client created after revocation without starting a request', async () => {
    const controller = new AbortController()
    controller.abort()
    const send = client(token, controller.signal, () => {})
    await expect(send('/orders?page=1')).rejects.toMatchObject({ status: 401 })
    expect(mock).not.toHaveBeenCalled()
  })
  it('keeps peer typing advisory and permits second operator; history does not advance revision', async () => {
    const area = await open()
    expect(root.querySelector('.log img')).toBeNull()
    await screen.findByText('<img src=x onerror=alert()>')
    await screen.findByText(/اپراتور دوم در حال نوشتن است/)
    click('پیام‌های پیشین')
    await screen.findByText('قدیمی')
    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    expect(requests('/presence')).toEqual([{ typing: true, expectedGeneration: generation }])
    click('ارسال')
    await screen.findByText('پاسخ من')
    expect(requests('/replies')).toEqual([{ text: 'پاسخ من', expectedRevision: 'start', expectedGeneration: generation, clientMessageId: expect.any(String) }])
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
    expect(sent[1]).toMatchObject({ expectedRevision: 'later', expectedGeneration: generation })
    expect(sent[0].expectedGeneration).toBe(generation)
    expect(sent[0].clientMessageId).not.toBe(sent[1].clientMessageId)
  })
  it('replaces contact, transcript, cursor and unsent draft when a head poll changes generation, ignoring a delayed typing response', async () => {
    vi.useFakeTimers()
    await start(root, 'test-ticket')
    click('پیام‌های پشتیبانی')
    await vi.advanceTimersByTimeAsync(0)
    click('منتظر پاسخ')
    await vi.advanceTimersByTimeAsync(0)
    const area = screen.getByRole<HTMLTextAreaElement>('textbox')
    expect(area).toBeEnabled()
    let completePresence!: (response: Response) => void
    mock.mockImplementationOnce(() => new Promise(resolve => { completePresence = resolve }))
    fireEvent.input(area, { target: { value: 'پیش‌نویس قدیمی' } })
    expect(requests('/presence')).toEqual([{ typing: true, expectedGeneration: generation }])

    const recent: Thread = {
      ...thread, generation: newGeneration, revision: 'fresh', name: 'کاربر جدید', mobile: 'NEW-TEST',
      peerTyping: false, nextBefore: null, messages: [{ ...thread.messages[0], id: 'm2', text: 'متن جدید' }],
    }
    mock.mockImplementation((url) => url === base + '/support/t1' ? Promise.resolve(json(recent)) : serve(url))
    await vi.advanceTimersByTimeAsync(5500)
    expect(screen.getByText('کاربر جدید')).toBeVisible()
    expect(screen.getByText('NEW-TEST')).toBeVisible()
    expect(screen.getByText('متن جدید')).toBeVisible()
    expect(screen.queryByText('کاربر آزمایشی', { exact: true })).toBeNull()
    expect(screen.queryByText('TEST', { exact: true })).toBeNull()
    expect(root.querySelector('.log')?.textContent).not.toContain('onerror')
    expect(screen.queryByRole('button', { name: 'پیام‌های پیشین' })).toBeNull()
    expect(area.value).toBe('')
    expect(screen.getByRole('button', { name: 'ارسال' })).toBeDisabled()
    expect(requests('/replies')).toHaveLength(0)
    completePresence(json({ peerTyping: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.queryByText(/در حال نوشتن است/)).toBeNull()

    fireEvent.input(area, { target: { value: 'پاسخ من' } })
    click('ارسال')
    await vi.advanceTimersByTimeAsync(0)
    expect(requests('/presence').at(-1)).toEqual({ typing: true, expectedGeneration: newGeneration })
    expect(requests('/replies')).toEqual([{ text: 'پاسخ من', expectedGeneration: newGeneration, expectedRevision: 'fresh', clientMessageId: expect.any(String) }])
  })
  it.each(['history', 'reply', 'presence', 'poll'] as const)('scrubs old private state and stops all polling on a terminal %s 404', async (route) => {
    vi.useFakeTimers()
    await start(root, 'test-ticket')
    click('پیام‌های پشتیبانی')
    await vi.advanceTimersByTimeAsync(0)
    click('منتظر پاسخ')
    await vi.advanceTimersByTimeAsync(0)
    const area = screen.getByRole<HTMLTextAreaElement>('textbox')
    expect(screen.getByText('کاربر آزمایشی', { exact: true })).toBeVisible()
    const stalePath = {
      history: '/support/t1?before=past', reply: '/support/t1/replies',
      presence: '/support/t1/presence', poll: '/support/t1',
    }[route]
    const before = mock.mock.calls.length
    mock.mockImplementation((url) => url === base + stalePath ? Promise.resolve(json({}, 404)) : serve(url))
    fireEvent.input(area, { target: { value: 'پیش‌نویس قدیمی' } })
    if (route === 'history') click('پیام‌های پیشین')
    if (route === 'reply') click('ارسال')
    await vi.advanceTimersByTimeAsync(route === 'poll' ? 5500 : 0)
    expect(mock.mock.calls.slice(before).some(([url]) => url === base + stalePath)).toBe(true)
    expect(screen.getByText(/دیگر در دسترس نیست/)).toBeVisible()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(area.value).toBe('')
    expect(root.textContent).not.toMatch(/کاربر آزمایشی|onerror|پیش‌نویس قدیمی|در حال نوشتن است/)
    expect(screen.queryByText('TEST', { exact: true })).toBeNull()
    const observed = mock.mock.calls.length
    await vi.advanceTimersByTimeAsync(20000)
    expect(mock).toHaveBeenCalledTimes(observed)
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
  it('loads a private image only on click and clears the canvas on revocation', async () => {
    const withImage: Thread = { ...thread, imagesAvailable: true, messages: [{ ...thread.messages[0], hasImage: true }] }
    mock.mockImplementation(url => url === base + '/support/t1' ? Promise.resolve(json(withImage))
      : url === base + '/support/t1/images/m1' ? Promise.resolve(json({ mime: 'image/jpeg', imageBase64: 'YWJj' })) : serve(url))
    const close = vi.fn()
    const drawImage = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 20, height: 15, close }))
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    try {
      await open()
      expect(mock.mock.calls.some(([url]) => url.includes('/images/'))).toBe(false)
      click('مشاهده تصویر خصوصی')
      await screen.findByRole('img', { name: 'تصویر خصوصی مشتری' })
      expect(drawImage).toHaveBeenCalledTimes(1)
      expect(close).toHaveBeenCalledTimes(1)
      expect(root.innerHTML).not.toContain('YWJj')
      expect(root.querySelector('.log img')).toBeNull()
      const imageCall = mock.mock.calls.find(([url]) => url.endsWith('/images/m1'))
      expect(imageCall?.[1]).toMatchObject({ credentials: 'omit', cache: 'no-store' })
      window.dispatchEvent(new Event('pagehide'))
      expect(root.querySelector('canvas')).toBeNull()
    } finally { context.mockRestore() }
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
    // Only the wall clock is relevant to the cooldown; request timers remain real.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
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
    vi.setSystemTime(new Date(Date.parse(now) + 59_999))
    await expect(next('/orders?page=1')).rejects.toMatchObject({ status: 429, wait: 1 })
    expect(mock).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date(Date.parse(now) + 60_000))
    await expect(next('/orders?page=1')).resolves.toEqual(list)
    expect(mock).toHaveBeenCalledTimes(2)
  })
})
