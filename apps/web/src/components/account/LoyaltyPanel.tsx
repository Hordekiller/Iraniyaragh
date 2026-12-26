import { RedemptionOptions } from './RedemptionOptions'
import { useCallback, useEffect, useState } from 'react'
import type { LoyaltyAccountView, LoyaltyEntryView } from '@iranyaragh/contracts'
import { formatTimestamp, toPersianDigits } from '../../lib/format'
import { useAuth, type AuthenticatedJsonRequest } from '../../state/auth-context'

const path = '/api/v1/loyalty/me'
const labels: Record<LoyaltyEntryView['kind'], string> = {
  PURCHASE: 'امتیاز خرید', PURCHASE_REVERSAL: 'اصلاح امتیاز خرید پس از بازپرداخت',
  REFERRAL: 'امتیاز معرفی دوست', REFERRAL_REVERSAL: 'اصلاح امتیاز معرفی دوستی',
}
const button = 'min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'
const number = (value: string) => toPersianDigits(value)

export function LoyaltyPanel() {
  const { request } = useAuth()
  const [opened, setOpened] = useState(false)
  const [account, setAccount] = useState<LoyaltyAccountView | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL

  const load = useCallback((scoped = request.forCurrentPrincipal()) =>
    scoped<LoyaltyAccountView>(path, { baseUrl, credentials: 'include' }), [baseUrl, request])

  useEffect(() => {
    if (!opened) return
    let current = true
    void load().then(({ data }) => {
      if (current) setAccount(data)
    }, () => {
      if (current) setError('اطلاعات باشگاه دریافت نشد. دوباره تلاش کنید.')
    })
    return () => { current = false }
  }, [load, opened])

  async function change(action: 'invite' | 'referral') {
    if (busy) return
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      const scoped: AuthenticatedJsonRequest = request.forCurrentPrincipal()
      await scoped(`${path}/${action}`, {
        baseUrl, credentials: 'include', method: 'POST', headers: { 'Idempotency-Key': `loyalty-${crypto.randomUUID()}` },
        ...(action === 'referral' ? { json: { code: code.trim() } } : {}),
      })
      setAccount((await load(scoped)).data)
      if (action === 'referral') {
        setCode('')
        setFeedback('کد معرف ثبت شد.')
      }
    } catch {
      setError('نتیجهٔ درخواست تأیید نشد. وضعیت باشگاه را دوباره دریافت کنید. کد معرف باید معتبر باشد و پیش از اولین سفارش ثبت شود.')
    } finally {
      setBusy(false)
    }
  }

  if (process.env.NEXT_PUBLIC_FIXTURE_AUTH === 'true') return null
  return <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5" aria-labelledby="account-loyalty">
    <h2 id="account-loyalty" className="text-lg font-black text-slate-950">باشگاه مشتریان</h2>
    {!opened && <button type="button" className={`mt-3 ${button}`} onClick={() => setOpened(true)}>مشاهده امتیازها و معرفی دوستان</button>}
    {error && <p role="alert" className="mt-3 text-sm text-red-800">{error} <button type="button" className="font-bold underline"
      onClick={() => { setError(''); void load().then(({ data }) => setAccount(data), () => setError('اطلاعات باشگاه دریافت نشد.')) }}>دریافت دوباره</button></p>}
    {opened && !account && !error && <p role="status" className="mt-3 text-sm">در حال دریافت باشگاه…</p>}
    {account && <div className="mt-3 space-y-4">
      <p className="text-base font-bold">ماندهٔ امتیاز {number(account.balance)}</p>
      {account.displayTier && <p className="text-sm text-slate-700">سطح بر اساس ماندهٔ فعلی: <bdi>{account.displayTier.label}</bdi> (صرفاً نمایشی)</p>}
      <RedemptionOptions />
      {account.rules.purchaseUnitIrr && <p className="text-sm text-slate-700">هر {number(account.rules.purchaseUnitIrr)} ریال از مبلغ پرداخت تأییدشده، یک امتیاز دارد.</p>}
      {account.rules.referralBonus && account.rules.referralFloorIrr && <div className="space-y-3">
        <p className="text-sm text-slate-700">با خرید تأییدشدهٔ دوست شما به مبلغ حداقل {number(account.rules.referralFloorIrr)} ریال، {toPersianDigits(account.rules.referralBonus)} امتیاز معرفی ثبت می‌شود.</p>
        {account.inviteCode ? <label className="block text-sm font-bold">کد دعوت شما
          <input readOnly dir="ltr" className="mt-1 block w-full max-w-sm rounded-xl border border-slate-300 px-3 py-2" value={account.inviteCode} />
        </label> : <button type="button" className={button} disabled={busy} onClick={() => void change('invite')}>دریافت کد دعوت</button>}
        {!account.referralRegistered && <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void change('referral') }}>
          <label className="block text-sm font-bold">کد معرف
            <input dir="ltr" maxLength={32} className="mt-1 block rounded-xl border border-slate-300 px-3 py-2" value={code}
              onChange={event => setCode(event.target.value)} />
          </label>
          <button type="submit" className={button} disabled={busy || !/^[a-fA-F0-9]{32}$/u.test(code.trim())}>ثبت کد معرف</button>
        </form>}
      </div>}
      {!account.rules.purchaseUnitIrr && account.rules.referralBonus === null && <p className="text-sm text-slate-700">قواعد دریافت امتیاز جدید در حال حاضر غیرفعال‌اند.</p>}
      {account.referralRegistered && <p className="text-sm text-slate-700">کد معرف برای حساب شما ثبت شده است.</p>}
      {feedback && <p role="status" className="text-sm text-green-800">{feedback}</p>}
      {account.recent.length > 0 && <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
        {account.recent.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
          <span>{labels[row.kind]} <span className="text-slate-600">· {formatTimestamp(row.createdAt)}</span></span>
          <bdi>{number(row.points)}</bdi>
        </li>)}
      </ul>}
    </div>}
  </section>
}
