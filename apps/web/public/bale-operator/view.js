// @ts-check
/** @typedef {import('../../src/types/bale-operator').Slot} Slot */

/**
 * DOM text only: never interpret messages, names or addresses as markup.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag @param {string} [className] @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, className = '', text = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = text.replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')
  return node
}

/** @param {string} text @param {string} css @param {() => void} click */
export function button(text, css, click) {
  const item = el('button', css, text)
  item.type = 'button'
  item.addEventListener('click', click)
  return item
}

/** @param {string} text @param {boolean} [error] */
export function status(text, error = false) {
  const item = el('p', error ? 'notice warning' : 'notice', text)
  item.setAttribute('role', error ? 'alert' : 'status')
  return item
}

/** @param {string} value */
export function idPath(value) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid record')
  return value
}

/** @param {Slot | null} value */
export function operator(value) {
  return value === 1 ? 'اپراتور اول' : value === 2 ? 'اپراتور دوم' : 'پشتیبانی'
}

const dateFormat = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
/** @param {string} iso */
export function date(iso) {
  return dateFormat.format(new Date(iso))
}

const digits = new Intl.NumberFormat('fa-IR')
/** @param {string} irr */
export function price(irr) {
  if (!/^[0-9]+$/.test(irr)) throw new Error('Invalid amount')
  const value = BigInt(irr)
  return value % 10n === 0n ? digits.format(value / 10n) + ' تومان' : digits.format(value) + ' ریال'
}

/** @param {string} label @param {string | null} value @param {boolean} [ltr] */
export function field(label, value, ltr = false) {
  const row = el('div', 'field')
  const content = el('bdi', '', value || 'ثبت نشده')
  if (value && ltr) content.dir = 'ltr'
  row.append(el('span', 'muted', label), content)
  return row
}

/** @param {import('../../src/types/bale-operator').Summary} order */
function fulfillment(order) {
  const label = { PENDING: 'در انتظار بررسی', PROCESSING: 'در حال آماده‌سازی', READY_TO_SHIP: 'آمادهٔ ارسال', SHIPPED: 'ارسال شده', DELIVERED: 'تحویل شده' }
  return order.fulfillmentStatus ? label[order.fulfillmentStatus] : null
}

/** @param {import('../../src/types/bale-operator').Summary} order @param {() => void} open */
export function orderCard(order, open) {
  if (order.status !== 'PAID') throw new Error('Unavailable')
  const btn = button('', 'card selectable', open)
  const head = el('span', 'line')
  head.append(el('strong', '', 'سفارش ' + order.orderNumber), el('span', 'badge', fulfillment(order) || 'پرداخت شده'))
  const value = el('span', 'line')
  value.append(el('strong', 'accent', price(order.grandTotalIrr)), el('span', 'muted', [digits.format(order.itemCount) + ' قلم', order.shippingMethod].filter(Boolean).join(' · ')))
  btn.append(head, el('span', 'muted', date(order.paidAt)), value)
  return btn
}

/** @param {import('../../src/types/bale-operator').Order} order */
export function orderView(order) {
  if (order.status !== 'PAID' || order.refundStatus != null || !order.items.length) throw new Error('Unavailable')
  const fragment = document.createDocumentFragment()
  const summary = el('section', 'card dark')
  summary.append(el('h2', '', 'سفارش ' + order.orderNumber), el('p', '', 'پرداخت شده · ' + date(order.paidAt)), el('strong', 'total', price(order.grandTotalIrr)))
  const customer = el('section', 'card')
  customer.append(el('h3', '', 'خریدار'), field('نام و نام خانوادگی', order.customer.name), field('شماره تماس', order.customer.phone, true))
  const shipping = el('section', 'card')
  shipping.append(el('h3', '', 'تحویل سفارش'), field('روش تحویل', order.shippingMethod), field('وضعیت', fulfillment(order)))
  if (order.recipient) {
    const recipient = order.recipient
    shipping.append(field('تحویل‌گیرنده', recipient.name), field('تلفن گیرنده', recipient.phone, true))
    if (order.shippingMethodCode?.trim().toLowerCase() !== 'pickup') shipping.append(field('نشانی', recipient.address), field('کد پستی', recipient.postalCode, true))
  }
  if (order.carrier) shipping.append(field('شرکت حمل', order.carrier))
  if (order.trackingCode) shipping.append(field('کد رهگیری', order.trackingCode, true))
  if (order.dispatchedAt) shipping.append(field('زمان ارسال', date(order.dispatchedAt)))
  const contents = el('section', 'card')
  contents.append(el('h3', '', 'اقلام سفارش'))
  for (const product of order.items) {
    const item = el('article', 'product')
    item.append(el('strong', '', product.name))
    if (product.variant) item.append(el('p', 'accent', product.variant))
    if (product.sku) item.append(field('کد کالا', product.sku, true))
    item.append(field('تعداد', digits.format(product.quantity)), field('قیمت واحد', price(product.unitPriceIrr)), field('مبلغ ردیف', price(product.lineTotalIrr)))
    contents.append(item)
  }
  const totals = el('section', 'card')
  totals.append(el('h3', '', 'ریز مبالغ'), field('جمع اقلام', price(order.subtotalIrr)), field('تخفیف', price(order.discountIrr)), field('هزینهٔ ارسال', price(order.shippingIrr)), field('مبلغ نهایی', price(order.grandTotalIrr)))
  if (order.invoicePublished && order.invoiceNumber) totals.append(field('شماره فاکتور', order.invoiceNumber, true))
  fragment.append(summary, customer, shipping, contents, totals)
  return fragment
}

/** @param {import('../../src/types/bale-operator').Conversation} thread @param {() => void} open */
export function threadCard(thread, open) {
  const btn = button('', 'card selectable', open)
  const head = el('span', 'line')
  const waiting = thread.lastSender === 'CUSTOMER'
  head.append(el('strong', '', thread.name || 'مشتری'), el('span', waiting ? 'badge waiting' : 'badge', waiting ? 'منتظر پاسخ' : 'پاسخ ' + operator(thread.operatorSlot)))
  btn.append(head, el('span', 'muted', date(thread.latestAt)))
  return btn
}

/** @param {import('../../src/types/bale-operator').Message} message @param {Slot} slot */
export function messageCard(message, slot) {
  const customer = message.sender === 'CUSTOMER'
  const participant = customer ? 'مشتری' : message.operatorSlot === slot ? 'شما' : operator(message.operatorSlot)
  const bubble = el('article', 'bubble' + (customer ? '' : ' staff'))
  const body = el('p', 'body', message.text)
  body.dir = 'auto'
  bubble.append(el('strong', '', participant), body, el('time', 'muted', date(message.createdAt)))
  return bubble
}
