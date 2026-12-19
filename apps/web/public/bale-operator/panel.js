// @ts-check
import { el, button, status, operator, orderCard, orderView, threadCard, idPath } from './view.js'
import { client, revoke, failure, PanelError } from './network.js'
import { openChat } from './chat.js'

/** @param {HTMLElement} root @param {string} launchTicket */
export async function start(root, launchTicket) {
  let ticket = launchTicket
  const life = new AbortController()
  const gate = { resumeAt: 0 }
  let key = ''
  let expiry = 0
  let slot = /** @type {import('../../src/types/bale-operator').Slot} */ (1)
  let timeout = 0
  let warning = 0
  let screen = new AbortController()
  let page = 1
  /** @type {string[]} */
  const cursors = ['']
  function lock(message = 'پنل بسته شد. برای ادامه، دوباره از داخل بله وارد شوید.') {
    if (life.signal.aborted) return
    life.abort()
    screen.abort()
    clearTimeout(timeout)
    clearTimeout(warning)
    if (key) revoke(key)
    key = ''
    ticket = ''
    const content = el('main', 'screen')
    content.append(el('h1', '', 'پنل اپراتور'), status(message, true))
    root.replaceChildren(content)
  }
  window.addEventListener('pagehide', () => lock(), { signal: life.signal })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || (expiry && Date.now() >= expiry)) lock()
  }, { signal: life.signal })
  const accessDenied = () => lock('دسترسی تأیید نشد. پنل را فقط با حساب اپراتور از داخل بله باز کنید.')
  try {
    const session = client('', life.signal, accessDenied)('/session', 'POST', { initData: ticket })
    ticket = ''
    /** @type {import('../../src/types/bale-operator').Session} */
    const response = await session
    if (life.signal.aborted) return
    expiry = Date.parse(response.expiresAt)
    if (!/^[\w-]{43}$/.test(response.token) || ![1, 2].includes(response.slot) || !(expiry > Date.now())) {
      accessDenied()
      return
    }
    key = response.token
    slot = response.slot
    timeout = window.setTimeout(() => lock('زمان دسترسی تمام شد. پنل را از داخل بله دوباره باز کنید.'), Math.min(300000, expiry - Date.now()))
  } catch (reason) {
    lock(failure(reason) + ' پنل را ببندید و از داخل بله باز کنید.')
    return
  }
  const header = el('header')
  const brand = el('div', 'brand')
  const logo = el('img')
  logo.src = '/brand/favicon-192.png'
  logo.width = 42
  logo.height = 42
  logo.alt = ''
  const title = el('div')
  title.append(el('span', 'muted', 'ایرانی یراق'), el('h1', '', 'پنل اپراتور'))
  brand.append(logo, title)
  const account = el('div', 'account')
  account.append(el('strong', '', operator(slot)), button('خروج', 'quiet', () => lock()))
  header.append(brand, account)
  const tabs = el('nav')
  tabs.setAttribute('aria-label', 'بخش‌های پنل')
  const orders = button('سفارش‌های پرداخت‌شده', 'tab', () => goToOrders(1))
  const support = button('پیام‌های پشتیبانی', 'tab', () => { cursors.length = 1; inbox() })
  tabs.append(orders, support)
  const main = el('main')
  main.tabIndex = -1
  const remaining = status('کمتر از یک دقیقه تا پایان نشست مانده است. پس از خروج، پیش‌نویس ذخیره نمی‌شود.')
  remaining.hidden = true
  warning = window.setTimeout(() => { remaining.hidden = false }, Math.max(0, expiry - Date.now() - 60000))
  root.replaceChildren(header, remaining, tabs, main)

  /** @param {HTMLButtonElement} active @param {() => void} [back] */
  function show(active, back) {
    screen.abort()
    screen = new AbortController()
    const signal = screen.signal
    orders.setAttribute('aria-pressed', String(active === orders))
    support.setAttribute('aria-pressed', String(active === support))
    const content = el('div', 'stack')
    content.append(status('در حال دریافت اطلاعات…'))
    main.replaceChildren()
    if (back) main.append(button('→ بازگشت به فهرست', 'quiet back', back))
    main.append(content)
    main.scrollTop = 0
    main.focus({ preventScroll: true })
    const send = client(key, signal, accessDenied, gate)
    return { content, signal, send }
  }
  /** @param {HTMLElement} target @param {unknown} reason @param {() => void} retry */
  function problem(target, reason, retry) {
    target.replaceChildren(status(failure(reason), true), button('تلاش دوباره', 'quiet', retry))
  }
  /** @param {() => void} reload @param {() => void} [back] @param {() => void} [next] */
  function pager(reload, back, next) {
    const bar = el('div', 'pager')
    if (back) bar.append(button('جدیدتر', 'quiet', back))
    bar.append(button('تازه‌سازی', 'quiet', reload))
    if (next) bar.append(button('قدیمی‌تر', 'quiet', next))
    return bar
  }

  /** @param {number} nextPage */
  function goToOrders(nextPage) {
    if (life.signal.aborted) return
    page = nextPage
    // Normal request failures offer a retry. Close the private view if rendering itself fails.
    listOrders().catch(() => lock('پنل نمایش داده نشد. دوباره از داخل بله وارد شوید.'))
  }
  function reloadOrders() { goToOrders(page) }
  async function listOrders() {
    const { content, signal, send } = show(orders)
    try {
      /** @type {import('../../src/types/bale-operator').Orders} */
      const list = await send('/orders?page=' + page)
      if (signal.aborted) return
      if (list.page !== page || !Array.isArray(list.items)) throw new PanelError(0)
      const cards = list.items.map(order => orderCard(order, () => orderDetail(order.id)))
      content.replaceChildren(pager(reloadOrders, page > 1 ? () => goToOrders(page - 1) : undefined,
        list.hasMore ? () => goToOrders(page + 1) : undefined),
      ...cards.length ? cards : [status('در این صفحه سفارش پرداخت‌شده‌ای برای نمایش نیست.')])
    } catch (reason) { if (!signal.aborted) problem(content, reason, reloadOrders) }
  }
  /** @param {string} id */
  async function orderDetail(id) {
    const { content, signal, send } = show(orders, reloadOrders)
    try {
      /** @type {import('../../src/types/bale-operator').Order} */
      const detail = await send('/orders/' + idPath(id))
      if (signal.aborted) return
      if (detail.id !== id) throw new PanelError(0)
      content.replaceChildren(orderView(detail))
    } catch (reason) { if (!signal.aborted) problem(content, reason, () => orderDetail(id)) }
  }
  /** @param {string} id */
  function readThread(id) {
    const { content, signal, send } = show(support, inbox)
    try { openChat(content, id, slot, send, signal) }
    catch (reason) { problem(content, reason, inbox) }
  }
  function inbox() {
    const { content, signal, send } = show(support)
    const cursor = cursors[cursors.length - 1]
    let previous = ''
    let timer = 0
    async function load() {
      if (signal.aborted) return
      let delay = 16000
      try {
        /** @type {import('../../src/types/bale-operator').Inbox} */
        const list = await send('/support' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''))
        if (signal.aborted) return
        const signature = JSON.stringify(list)
        if (signature !== previous) {
          const cards = list.threads.map(thread => threadCard(thread, () => readThread(thread.id)))
          const next = list.nextCursor
          content.replaceChildren(pager(inbox, cursor ? () => { cursors.pop(); inbox() } : undefined,
            next ? () => { cursors.push(next); inbox() } : undefined),
          ...cards.length ? cards : [status('پیام پشتیبانی برای نمایش نیست.')])
          previous = signature
        }
      } catch (reason) {
        if (signal.aborted) return
        previous = ''
        problem(content, reason, inbox)
        delay = Math.max(30000, reason instanceof PanelError ? reason.wait : 0)
      }
      if (!cursor && !signal.aborted) timer = window.setTimeout(load, delay)
    }
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    void load()
  }
  await listOrders()
}
