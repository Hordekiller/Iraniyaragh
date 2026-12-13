import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Package } from 'lucide-react'
import type { OrderSummary } from '@iranyaragh/contracts'
import { useOptionalOrderApi } from '../../state/order-context'
import { formatTimestamp, formatToman, toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { FULFILLMENT_STATUS_LABEL, ORDER_STATUS_LABEL } from '../../services/commerce/presentation'

function isCurrent(order: OrderSummary) {
  if (order.status === 'PENDING_PAYMENT') return true
  if (order.status !== 'PAID' && order.status !== 'CREDIT_APPROVED') return false
  return order.fulfillmentStatus !== 'DELIVERED' && order.fulfillmentStatus !== 'RETURNED' && order.fulfillmentStatus !== 'CANCELLED'
}

export function AccountOrderOverview() {
  const api = useOptionalOrderApi()
  const [page, setPage] = useState<OrderSummary[] | null>(null)
  const [failure, setFailure] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!api) return
    let ignore = false
    void api.listOrders().then(result => {
      if (!ignore) { setPage(result.items); setFailure(false) }
    }).catch(() => { if (!ignore) setFailure(true) })
    return () => { ignore = true }
  }, [api, retry])

  if (!api) return null
  const recent = page?.filter(isCurrent).slice(0, 3) ?? []
  const displayed = recent.length > 0 ? recent : page?.slice(0, 1) ?? []
  const heading = recent.length > 0 ? 'سفارش‌های اخیر در جریان' : 'آخرین سفارش'
  return <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="account-order-overview">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="account-order-overview" className="flex items-center gap-2 font-extrabold text-slate-950">
        <Package size={18} aria-hidden="true" /> {heading}
      </h2>
      <Link to={ROUTES.orders} className="inline-flex min-h-10 items-center gap-2 rounded-md px-1 text-sm font-bold text-indigo-800 focus-visible:outline-2">
        تاریخچه خرید <ArrowLeft size={14} aria-hidden="true" />
      </Link>
    </div>
    {failure ? <p className="text-sm text-slate-700">وضعیت سفارش‌ها دریافت نشد. <button type="button" className="min-h-10 rounded px-1 font-bold text-indigo-800 underline" onClick={() => { setFailure(false); setRetry(n => n + 1) }}>تلاش دوباره</button></p>
      : !page ? <p role="status" className="text-sm text-slate-700">در حال دریافت سفارش‌های اخیر…</p>
        : displayed.length === 0 ? <p className="text-sm text-slate-700">سفارشی در این حساب ثبت نشده است.</p> : null}
    {displayed.length > 0 && <ul className="mt-2 divide-y divide-slate-200">
      {displayed.map(order => <li key={order.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
        <div>
          <p className="font-bold text-slate-900">سفارش <bdi>{toPersianDigits(order.number)}</bdi></p>
          <p className="text-xs leading-6 text-slate-700">{formatTimestamp(order.createdAt)} · {formatToman(order.totals.total.amount)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-bold text-slate-800">
            {order.fulfillmentStatus ? FULFILLMENT_STATUS_LABEL[order.fulfillmentStatus] : ORDER_STATUS_LABEL[order.status]}
          </span>
          <Link to={ROUTES.order(order.id)} className="inline-flex min-h-10 items-center rounded-md px-1 font-bold text-indigo-800 underline-offset-4 hover:underline focus-visible:outline-2">جزئیات سفارش</Link>
        </div>
      </li>)}
    </ul>}
  </section>
}
