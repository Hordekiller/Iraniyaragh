import { useId, useState } from 'react'
import { MapPin, Truck } from 'lucide-react'
import type { CommerceEstimateLine } from '@iranyaragh/contracts'
import { formatToman, toPersianDigits } from '../../lib/format'
import type { useCommerceEstimate } from './useCommerceEstimate'

const destinationInput = 'min-h-11 min-w-0 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-orange-600'

export function DeliveryEstimate({ estimate }: { estimate: ReturnType<typeof useCommerceEstimate> }) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [provinceId, setProvinceId] = useState('')
  const shipping = estimate.value?.shipping
  if (!shipping && !estimate.destination && !editing) return null
  if (shipping?.state === 'UNAVAILABLE' && !estimate.destination && !editing) return null
  const showForm = editing || shipping?.state === 'CHOOSE_DESTINATION'
  const selectedProvince = estimate.geography?.provinces.find(province => province.id === estimate.destination?.provinceId)
  const selectedCity = selectedProvince?.cities.find(city => city.id === estimate.destination?.cityId)
  const chosenProvinceId = editing ? provinceId : selectedProvince?.id ?? provinceId
  const province = estimate.geography?.provinces.find(item => item.id === chosenProvinceId)
  return <section aria-labelledby={id} className="my-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-slate-900 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="flex items-center gap-2 text-sm font-extrabold"><Truck size={17} aria-hidden="true" /> شرایط ارسال</h2>
      {selectedCity && <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1 text-xs font-bold text-indigo-800 underline-offset-4 hover:underline focus-visible:outline-2"
        onClick={() => { setProvinceId(selectedProvince?.id ?? ''); setEditing(true) }}>
        <MapPin size={14} aria-hidden="true" /> تغییر مقصد · {selectedCity.name}
      </button>}
    </div>
    {showForm && <div className="mt-2 space-y-2">
      <p className="text-xs leading-6 text-slate-700">شهر مقصد را برای بررسی شرایط ارسال انتخاب کنید.</p>
      {estimate.geographyFailed && <button type="button" onClick={estimate.retryGeography} className="min-h-10 rounded-lg px-2 text-sm font-bold text-indigo-800 underline">تلاش دوباره برای دریافت مقصدها</button>}
      {estimate.geography && <div className="grid gap-2 sm:grid-cols-2">
        <select className={destinationInput} aria-label="استان مقصد ارسال" value={chosenProvinceId} onChange={event => setProvinceId(event.target.value)}>
          <option value="">استان</option>
          {estimate.geography.provinces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className={destinationInput} aria-label="شهر مقصد ارسال" disabled={!province}
          value={province?.id === selectedProvince?.id ? selectedCity?.id ?? '' : ''}
          onChange={event => {
            if (!province || !event.target.value || !estimate.geography) return
            estimate.selectDestination({ version: estimate.geography.version, provinceId: province.id, cityId: event.target.value })
            setEditing(false)
          }}>
          <option value="">شهر</option>
          {province?.cities.map(city => <option key={city.id} value={city.id}>{city.county ? `${city.name} — ${city.county}` : city.name}</option>)}
        </select>
      </div>}
    </div>}
    {!showForm && <div aria-live="polite" className="mt-1 text-sm leading-6">
      {shipping?.state === 'FREE' && <p className="font-bold text-emerald-800">ارسال رایگان با {shipping.methodTitle}</p>}
      {shipping?.state === 'UNAVAILABLE' && <p className="text-slate-700">این ترکیب خرید برای مقصد انتخاب‌شده مشمول ارسال رایگان نیست.</p>}
      {shipping?.state === 'PROGRESS' && <>
        <p className="font-semibold">شرایط ارسال رایگان با {shipping.methodTitle}</p>
        <progress value={shipping.progress} max={100} aria-label="پیشرفت شرایط ارسال رایگان"
          className="block h-1.5 w-full overflow-hidden rounded-full accent-emerald-700 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-emerald-700" />
        {shipping.remainingAmount.amount !== '0' && <p className="mt-1 text-xs text-slate-700">{formatToman(shipping.remainingAmount.amount)} تا حداقل مبلغ</p>}
        {shipping.remainingQuantity > 0 && <p className="mt-1 text-xs text-slate-700">{toPersianDigits(shipping.remainingQuantity)} کالای مشمول تا حداقل تعداد</p>}
      </>}
      {!shipping && !estimate.failed && <p className="text-slate-700">در حال بررسی شرایط مقصد…</p>}
    </div>}
    {estimate.failed && <button type="button" className="mt-1 min-h-9 text-xs font-bold text-indigo-800 underline" onClick={estimate.retry}>محاسبه دوباره شرایط ارسال</button>}
  </section>
}

export function QuantityPricing({ line, choose, disabled }: { line?: CommerceEstimateLine; choose: (quantity: number) => void; disabled?: boolean }) {
  if (!line || (!line.current && !line.tiers.length)) return null
  const next = line.tiers.find(tier => tier.quantity > line.quantity)
  const hasTiers = line.tiers.length > 0 || Boolean(line.current && line.current.tierSaving.amount !== '0')
  return <section aria-label="قیمت‌گذاری خرید تعدادی" className="mt-4 rounded-xl border border-slate-200 p-3.5 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-extrabold text-slate-950">{hasTiers ? 'تخفیف پلکانی' : 'خرید همکاری'}</h2>
      <p className="text-xs text-slate-600">قیمت عادی هر عدد {formatToman(line.publicUnitPrice.amount)}</p>
    </div>
    {line.current && <div className="mt-2 rounded-lg bg-emerald-50 p-2.5 text-sm leading-6 text-emerald-900">
      <p className="font-extrabold">{line.current.trade ? 'قیمت همکاری' : 'قیمت پلکانی فعال'} · {formatToman(line.current.lineTotal.amount)} برای {toPersianDigits(line.quantity)} عدد</p>
      <p className="text-xs">{line.current.unitPrice && <>هر عدد {formatToman(line.current.unitPrice.amount)} · </>}{formatToman(line.current.trade ? line.current.tradeSaving.amount : line.current.tierSaving.amount)} {line.current.trade ? 'صرفه‌جویی همکاری' : 'صرفه‌جویی پلکانی'}</p>
    </div>}
    {next && <p className="mt-2 text-xs leading-6 text-slate-700">{toPersianDigits(next.quantity - line.quantity)} عدد تا پلهٔ بعدی</p>}
    {line.tiers.length > 0 && <ul className="mt-2 divide-y divide-slate-200">
      {line.tiers.map(tier => <li key={tier.quantity}>
        <button type="button" disabled={disabled} onClick={() => choose(tier.quantity)}
          aria-current={tier.quantity === line.quantity && Boolean(line.current) ? 'true' : undefined}
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded px-1 py-2 text-start text-xs hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-orange-600 disabled:opacity-50">
          <span className="font-bold text-slate-900">{toPersianDigits(tier.quantity)} عدد{tier.trade ? ' · همکاری' : ''}{tier.quantity === line.quantity && line.current ? ' · فعال' : ''}</span>
          <span className="font-bold text-indigo-800">{tier.unitPrice ? `هر عدد ${formatToman(tier.unitPrice.amount)}` : formatToman(tier.lineTotal.amount)}</span>
          <span className="basis-full text-slate-600">صرفه‌جویی پلکانی {formatToman(tier.tierSaving.amount)}</span>
        </button>
      </li>)}
    </ul>}
  </section>
}
