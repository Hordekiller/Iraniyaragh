import { useEffect, useState } from 'react'
import type { RedemptionOption } from '@iranyaragh/contracts'
import { useAuth } from '../../state/auth-context'
import { toPersianDigits } from '../../lib/format'

type Props = {
  quoteId?: string
  selected?: string
  disabled?: boolean
  onSelect?: (option?: RedemptionOption) => void
}

export function RedemptionOptions({ quoteId, selected, disabled, onSelect }: Props) {
  const { request } = useAuth()
  const [items, setItems] = useState<RedemptionOption[]>([])
  useEffect(() => {
    let current = true
    const query = quoteId ? '?quoteId=' + encodeURIComponent(quoteId) : ''
    const load = async () => {
      const result = await request.forCurrentPrincipal()<{ options: RedemptionOption[] }>(
        '/api/v1/loyalty/me/redemption' + query, { baseUrl: process.env.NEXT_PUBLIC_API_BASE_URL, credentials: 'include' })
      if (current && Array.isArray(result.data.options)) setItems(result.data.options)
    }
    void load().catch(() => { if (current) setItems([]) })
    return () => { current = false }
  }, [request, quoteId])
  if (!items.length) return null
  return <fieldset className="my-4 min-w-0 rounded-xl border border-slate-200 bg-white p-4 text-right text-sm text-slate-900" disabled={disabled}>
    <legend className="rounded bg-white px-2 font-bold">تخفیف با امتیاز</legend>
    {onSelect ? <label className="flex min-h-11 items-center gap-2">
      <input type="radio" name="redeem" checked={!selected} onChange={() => onSelect()} />بدون استفاده از امتیاز
    </label> : <p>برآورد سبد فعلی پیش از ارسال؛ انتخاب نهایی هنگام ثبت سفارش</p>}
    {items.map(item => <label key={item.key} className="flex min-h-11 items-center gap-2">
      {onSelect && <input type="radio" name="redeem" checked={selected === item.key} onChange={() => onSelect(item)} />}
      {toPersianDigits(item.percent)}٪ با {toPersianDigits(item.points)} امتیاز؛ تخفیف دقیق {toPersianDigits(item.discountIrr)} ریال
    </label>)}
    {onSelect && <p>امتیازها تا تعیین تکلیف پرداخت رزرو می‌شوند. بازگرداندن امتیاز پس از بازپرداخت نیازمند بررسی است.</p>}
  </fieldset>
}
