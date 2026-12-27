import { useContext, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CreditCard, FileText, MapPin, Package, RefreshCw, Truck } from 'lucide-react'
import type { CustomerInvoiceListResponse, CustomerInvoiceSummary, OrderDetail } from '@iranyaragh/contracts'
import { useOrderApi } from '../state/order-context'
import { useAuth } from '../state/auth-context'
import { CartContext } from '../state/cart-context'
import { formatTimestamp, formatToman, toPersianDigits } from '../lib/format'
import { ROUTES } from '../lib/routes'
import { commerceErrorMessage } from '../services/commerce/errors'
import {
  FULFILLMENT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  PAYMENT_STATUS_LABEL,
  orderStatusClass,
} from '../services/commerce/presentation'
import { SessionRestoring } from '../components/account/AccountNavigation'

export function OrderDetailPage() {
  const auth = useAuth()
  const { id = '' } = useParams<{ id: string }>()
  if (auth.state.phase !== 'authenticated' && (!auth.restored || auth.state.restoring)) return <SessionRestoring />
  return <OrderDetailContents key={`${auth.state.principal?.userId}:${auth.identityVersion}:${id}`} />
}

function OrderDetailContents() {
  const api = useOrderApi()
  const auth = useAuth()
  const { id = '' } = useParams<{ id: string }>()
  const [reload, setReload] = useState(0)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<unknown>(null)
  const cancelKey = useRef<string | null>(null)
  const inFlight = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const requestKey = `${auth.state.phase}:${id}:${reload}`
  const [result, setResult] = useState<{
    key: string
    order: OrderDetail | null
    error: unknown | null
  }>({ key: '', order: null, error: null })

  useEffect(() => {
    if (auth.state.phase !== 'authenticated') return
    let active = true
    api
      .getOrder(id)
      .then((value) => {
        if (active) setResult({ key: requestKey, order: value, error: null })
      })
      .catch((cause) => {
        if (active) setResult({ key: requestKey, order: null, error: cause })
      })
    return () => {
      active = false
    }
  }, [api, auth.state.phase, id, requestKey])

  const order = result.key === requestKey ? result.order : null
  const error = result.key === requestKey ? result.error : null

  // The published invoice of this order, if one exists. A failed lookup only hides the link;
  // it never blocks or alters the order page.
  const [invoiceResult, setInvoiceResult] = useState<{ key: string; invoice: CustomerInvoiceSummary | null }>({ key: '', invoice: null })
  const loadedOrderId = order?.id
  useEffect(() => {
    if (auth.state.phase !== 'authenticated' || !loadedOrderId) return
    let current = true
    auth.request
      .forCurrentPrincipal()<CustomerInvoiceListResponse['data']>(`/api/v1/customers/me/invoices?offset=0&limit=1&orderId=${encodeURIComponent(loadedOrderId)}`)
      .then((response) => {
        const found = response.data.items.find((item) => item.orderId === loadedOrderId) ?? null
        if (current) setInvoiceResult({ key: requestKey, invoice: found })
      })
      .catch(() => {
        if (current) setInvoiceResult({ key: requestKey, invoice: null })
      })
    return () => {
      current = false
    }
  }, [auth.request, auth.state.phase, loadedOrderId, requestKey])
  const invoice = invoiceResult.key === requestKey ? invoiceResult.invoice : null

  async function cancelOrder() {
    if (!order || order.status !== 'PENDING_PAYMENT' || !confirmCancel || inFlight.current) return
    inFlight.current = true
    setCancelling(true)
    setCancelError(null)
    try {
      cancelKey.current ??= `order-cancel-${crypto.randomUUID()}`
      const cancelled = await api.cancelOrder(order.id, cancelKey.current)
      if (!active.current) return
      if (cancelled.id !== order.id || cancelled.status !== 'CANCELLED') throw new Error('Unconfirmed cancellation')
      setConfirmCancel(false)
      setReload((value) => value + 1)
    } catch (cause) {
      if (active.current) setCancelError(cause)
    } finally {
      inFlight.current = false
      if (active.current) setCancelling(false)
    }
  }

  if (auth.state.phase !== 'authenticated')
    return (
      <Notice
        title="برای مشاهده سفارش وارد شوید"
        action={
          <button type="button" onClick={auth.open} className={buttonClass}>
            ورود / ثبت‌نام
          </button>
        }
      />
    )
  if (!order && !error)
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-[960px] px-4 py-20 text-center text-slate-500"
      >
        در حال دریافت جزئیات سفارش…
      </div>
    )
  if (error || !order)
    return (
      <Notice
        title="جزئیات سفارش دریافت نشد"
        description={commerceErrorMessage(error)}
        action={
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className={buttonClass}
          >
            <RefreshCw size={16} /> تلاش دوباره
          </button>
        }
      />
    )

  const deliveryEvent = order.timeline.find((entry) => entry.domain === 'FULFILLMENT' && entry.to === 'DELIVERED')

  return (
    <div className="mx-auto max-w-[960px] px-4 py-8 lg:px-6 lg:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to={ROUTES.orders} className="text-xs font-bold text-amber-700">
            بازگشت به سفارش‌ها
          </Link>
          <h1 className="mt-2 text-2xl font-black text-slate-950">
            سفارش <span dir="ltr">{order.number}</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            ثبت‌شده در {formatTimestamp(order.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={cancelling} onClick={() => setReload((value) => value + 1)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">
            به‌روزرسانی وضعیت سفارش
          </button>
          <span
            className={`rounded-full border px-3 py-1.5 text-xs font-bold ${orderStatusClass(order.status)}`}
          >
            {ORDER_STATUS_LABEL[order.status]}
          </span>
          {order.status === 'PENDING_PAYMENT' && (
            <Link
              to={ROUTES.payment(order.id)}
              data-help="order-check-payment"
              className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-black text-slate-950"
            >
              بررسی وضعیت پرداخت
            </Link>
          )}
        </div>
      </div>

      {order.status === 'PENDING_PAYMENT' && <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4" aria-label="لغو سفارش">
        {!confirmCancel ? <button type="button" data-help="order-cancel" onClick={() => setConfirmCancel(true)} className="text-sm font-bold text-red-700 underline">لغو سفارش پرداخت‌نشده</button> : <div>
          <p className="text-sm leading-7 text-slate-700">این سفارش را لغو می‌کنید؟ موجودی رزروشده آزاد می‌شود. اگر پرداختی در درگاه انجام داده‌اید، پیش از لغو وضعیت پرداخت را بررسی کنید؛ لغو سفارش به معنی استرداد وجه نیست.</p>
          <div className="mt-3 flex gap-3">
            <button type="button" disabled={cancelling} onClick={() => void cancelOrder()} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-bold text-white">{cancelling ? 'در حال بررسی لغو…' : 'تأیید لغو سفارش'}</button>
            <button type="button" disabled={cancelling} onClick={() => setConfirmCancel(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">انصراف</button>
          </div>
        </div>}
        {Boolean(cancelError) && <p role="alert" className="mt-3 text-sm font-bold text-red-700">لغو سفارش تأیید نشد. وضعیت سفارش را به‌روزرسانی کنید؛ تلاش دوباره با همان درخواست انجام می‌شود. {commerceErrorMessage(cancelError)}</p>}
      </section>}

      {['PAID', 'CREDIT_APPROVED', 'RETURNED'].includes(order.status) && !order.truncation.items && order.items.length > 0 && <ReorderPurchase orderId={order.id} />}

      {invoice && (
        <section aria-label="فاکتور سفارش" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-emerald-900">
            <FileText size={18} /> فاکتور این سفارش صادر شده است: <span dir="ltr">{invoice.number}</span>
          </p>
          <Link to={ROUTES.invoice(invoice.id)} className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-black text-white">
            مشاهده و دریافت فاکتور
          </Link>
        </section>
      )}

      <section className="mt-6 rounded-[24px] border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 font-black text-slate-950">
          <Package size={19} /> اقلام سفارش
        </h2>
        <ul className="mt-4 divide-y divide-slate-100">
          {order.items.map((item) => (
            <li
              key={item.variantId}
              className="flex flex-wrap items-center justify-between gap-3 py-4"
            >
              <div className="min-w-0">
                <p className="font-bold text-slate-950">{item.productTitle}</p>
                {item.variantTitle && (
                  <p className="mt-1 text-xs text-slate-500">
                    {item.variantTitle}
                  </p>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  کد کالا: <span dir="ltr">{item.sku}</span> · تعداد{' '}
                  {toPersianDigits(item.quantity)}
                </p>
              </div>
              <span className="font-black text-slate-950">
                {formatToman(item.lineTotal.amount)}
              </span>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-sm">
          <MoneyRow label="جمع کالاها" amount={order.totals.subtotal.amount} />
          <MoneyRow label="تخفیف" amount={order.totals.discount.amount} />
          <MoneyRow label="ارسال" amount={order.totals.shipping.amount} />
          <MoneyRow
            label="مبلغ نهایی"
            amount={order.totals.total.amount}
            strong
          />
        </dl>
      </section>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section className="rounded-[24px] border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-2 font-black text-slate-950">
            <CreditCard size={19} /> پرداخت
          </h2>
          <p className="mt-4 text-sm text-slate-600">
            آخرین وضعیت:{' '}
            <strong className="text-slate-950">
              {order.payment.latestStatus
                ? PAYMENT_STATUS_LABEL[order.payment.latestStatus]
                : 'پرداختی آغاز نشده'}
            </strong>
          </p>
          <p className="mt-2 text-xs text-slate-500">
            تعداد تلاش‌ها: {toPersianDigits(order.payment.attemptCount)}
          </p>
          {order.payments.length > 0 && (
            <ul className="mt-4 space-y-2">
              {order.payments.map((payment) => (
                <li
                  key={payment.id}
                  className="rounded-xl bg-slate-50 p-3 text-xs"
                >
                  <span className="font-bold">
                    {PAYMENT_STATUS_LABEL[payment.status]}
                  </span>
                  <span className="mr-2 text-slate-500">
                    {formatTimestamp(payment.updatedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-[24px] border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-2 font-black text-slate-950">
            <Truck size={19} /> ارسال
          </h2>
          <p className="mt-4 text-sm text-slate-600">
            روش:{' '}
            <strong className="text-slate-950">
              {order.shippingMethod.title}
            </strong>
          </p>
          <p className="mt-2 text-sm text-slate-600">
            وضعیت:{' '}
            <strong className="text-slate-950">
              {order.fulfillmentStatus
                ? FULFILLMENT_STATUS_LABEL[order.fulfillmentStatus]
                : 'هنوز آغاز نشده'}
            </strong>
          </p>
          {order.pendingTrackingShipment && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              <p>حامل: <strong>{order.pendingTrackingShipment.carrier}</strong></p>
              <p className="mt-1">کد رهگیری هنوز ثبت نشده است.</p>
              <p className="mt-1 text-xs">ثبت ارسال: {formatTimestamp(order.pendingTrackingShipment.dispatchedAt)}</p>
            </div>
          )}
          {order.shipment && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              <p>حامل: <strong>{order.shipment.carrier}</strong></p>
              <p className="mt-1">کد رهگیری: <strong dir="ltr">{order.shipment.trackingCode}</strong></p>
              <p className="mt-1 text-xs">ثبت ارسال: {formatTimestamp(order.shipment.dispatchedAt)}</p>
              {order.shipment.status === 'DELIVERED' && (
                <p className="mt-1 text-xs">تحویل تأیید شد{deliveryEvent ? ` · ${formatTimestamp(deliveryEvent.createdAt)}` : ''}</p>
              )}
            </div>
          )}
        </section>
      </div>

      {order.address && (
        <section className="mt-4 rounded-[24px] border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-2 font-black text-slate-950">
            <MapPin size={19} /> نشانی تحویل
          </h2>
          <div className="mt-4 text-sm leading-7 text-slate-700">
            <p className="font-bold text-slate-950">
              {order.address.recipient}
            </p>
            <p>
              {order.address.city}، {order.address.address}
            </p>
            <p>
              کد پستی: {toPersianDigits(order.address.postalCode)} · همراه:{' '}
              {toPersianDigits(order.address.mobile)}
            </p>
          </div>
        </section>
      )}
    </div>
  )
}

function MoneyRow({
  label,
  amount,
  strong = false,
}: {
  label: string
  amount: string
  strong?: boolean
}) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-100 pt-3 text-base font-black text-slate-950' : 'text-slate-600'}`}
    >
      <dt>{label}</dt>
      <dd>{formatToman(amount)}</dd>
    </div>
  )
}
const buttonClass =
  'mx-auto mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-6 font-bold text-white hover:bg-black'
function ReorderPurchase({ orderId }: { orderId: string }) {
  const cart = useContext(CartContext)
  const [phase, setPhase] = useState<'idle' | 'sending' | 'confirmed'>('idle')
  const [failure, setFailure] = useState<unknown>(null)

  if (!cart) return null
  const { reorder, state, reload } = cart
  const ready = state.owner === 'customer' && state.phase === 'ready'

  async function addToCart() {
    if (phase !== 'idle' || !ready) return
    setPhase('sending')
    setFailure(null)
    try {
      setPhase(await reorder(orderId) ? 'confirmed' : 'idle')
    } catch (error) {
      setFailure(error)
      setPhase('idle')
    }
  }

  return <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-4" aria-label="خرید دوباره">
    <p className="text-sm leading-7 text-slate-700">اقلام این سفارش پس از بررسی موجودی، با قیمت روز به سبد فعلی اضافه می‌شوند.</p>
    {phase === 'confirmed' ? <div className="mt-2">
      <p role="status" className="text-sm font-bold text-emerald-800">اقلام به سبد خرید اضافه شدند.</p>
      <Link to={ROUTES.cart} className={buttonClass}>مشاهده سبد خرید</Link>
    </div> : <button type="button" disabled={!ready || phase === 'sending'} onClick={() => void addToCart()} className={`${buttonClass} mt-2 disabled:opacity-50`}>
      {phase === 'sending' ? 'در حال بررسی و افزودن…' : 'افزودن دوباره به سبد'}
    </button>}
    {state.phase === 'error' && <button type="button" onClick={() => void reload().catch(() => undefined)} className="mt-2 block min-h-11 text-sm font-bold text-amber-800 underline">دریافت دوبارهٔ سبد خرید</button>}
    {Boolean(failure) && <p role="alert" className="mt-2 text-sm text-red-800">افزودن اقلام تأیید نشد. {commerceErrorMessage(failure)}</p>}
  </section>
}

function Notice({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action: React.ReactNode
}) {
  return (
    <div className="mx-auto max-w-[620px] px-4 py-20 text-center">
      <h1 className="text-xl font-black text-slate-950">{title}</h1>
      {description && (
        <p className="mt-2 text-sm text-slate-500">{description}</p>
      )}
      {action}
    </div>
  )
}
