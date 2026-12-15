import type { CommerceEstimateLine, Money } from '@iranyaragh/contracts'
import { formatToman, toPersianDigits } from '../../lib/format'
import { isMoney } from '../../lib/money'

export function ProductQuantityPrice({ line, fallback, quantity, pending, failed, startingAt, retry }: {
  line?: CommerceEstimateLine
  fallback: Money | null
  quantity: number
  pending: boolean
  failed: boolean
  startingAt: boolean
  retry: () => void
}) {
  const ordinary = line?.publicUnitPrice ?? fallback
  const current = line?.current
  const unit = current ? current.unitPrice : ordinary
  const total = current?.lineTotal.amount ?? (line && isMoney(ordinary) && Number.isSafeInteger(quantity) && quantity > 0 ? String(BigInt(ordinary.amount) * BigInt(quantity)) : null)
  return <div className="space-y-1">
    <div aria-live="polite" aria-atomic="true" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="text-xs text-slate-600">{startingAt ? 'قیمت از' : current ? current.trade ? 'قیمت همکاری هر عدد' : 'هر عدد با تخفیف' : 'قیمت هر عدد'}</span>
      <span className="text-xl font-black text-slate-900">
        {unit ? formatToman(unit.amount) : current ? 'وابسته به تعداد' : 'قیمت در دسترس نیست'}
      </span>
      {current && current.tierSaving.amount !== '0' ? <a href="#product-quantity-tiers" className="rounded-full bg-blue-50 px-2 py-1 text-xs font-bold text-blue-900">تخفیف پلکانی فعال</a>
        : (line?.tiers.length ?? 0) > 0 && <a href="#product-quantity-tiers" className="rounded-full bg-blue-50 px-2 py-1 text-xs font-bold text-blue-900">مشاهدهٔ تخفیف پلکانی</a>}
      {quantity > 1 && <span className="basis-full text-xs font-bold text-slate-800">
        {total !== null ? <>جمع {toPersianDigits(quantity)} عدد: {formatToman(total)}</>
          : pending ? 'در حال بررسی قیمت این تعداد…' : failed ? 'قیمت این تعداد تأیید نشد' : null}
      </span>}
    </div>
    {failed && <button type="button" className="text-xs font-bold text-blue-900 underline" onClick={retry}>بررسی دوباره قیمت</button>}
  </div>
}
