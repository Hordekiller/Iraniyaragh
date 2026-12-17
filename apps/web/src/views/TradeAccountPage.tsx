import { useEffect, useState, type FormEvent } from 'react'
import type { CustomerTradeAccount, CustomerTradeAccountResponse, CustomerTradeApplication } from '@iranyaragh/contracts'
import { TradeQuickOrder } from '../components/account/TradeQuickOrder'
import { AccountNavigation, SessionRestoring } from '../components/account/AccountNavigation'
import { AuthApiError } from '../lib/auth/errors'
import { initializeCustomerAccount } from '../services/customer-account'
import { useAuth, type AuthenticatedJsonRequest } from '../state/auth-context'

const path = '/api/v1/customers/me/trade'
const labels = { PENDING: 'در انتظار بررسی', APPROVED: 'تأیید شده', REJECTED: 'رد شده', REVOKED: 'دسترسی لغو شده' }
const actionClass = 'inline-flex min-h-11 items-center rounded-xl bg-slate-950 px-5 font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'

export function TradeAccountPage() {
  const { state, restored, request, identityVersion, open } = useAuth()
  if (state.phase !== 'authenticated' && (!restored || state.restoring)) return <SessionRestoring />
  return <div className="mx-auto max-w-[960px] px-4 py-7 lg:px-6">
    <h1 className="text-2xl font-black text-slate-950">حساب همکاری کابینت‌سازان</h1>
    {state.phase === 'authenticated' ? <>
      <AccountNavigation />
      <TradeApplication key={identityVersion} request={request} />
    </> : <button type="button" className={`${actionClass} mt-5`} onClick={open}>ورود به حساب کاربری</button>}
  </div>
}

function TradeApplication({ request }: { request: AuthenticatedJsonRequest }) {
  const [trade, setTrade] = useState<CustomerTradeAccount | null>(null)
  const [name, setName] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState<{ input: CustomerTradeApplication; key: string } | null>(null)

  useEffect(() => {
    const abort = new AbortController()
    const scoped = request.forCurrentPrincipal()
    async function load() {
      try {
        return (await scoped<CustomerTradeAccountResponse['data']>(path)).data.trade
      } catch (cause) {
        if (abort.signal.aborted || !(cause instanceof AuthApiError && cause.statusCode === 404)) throw cause
        await initializeCustomerAccount(scoped)
        return (await scoped<CustomerTradeAccountResponse['data']>(path)).data.trade
      }
    }
    void load().then(result => {
      if (abort.signal.aborted) return
      setTrade(result)
      setName(result?.businessName ?? '')
      setReady(true)
    }).catch(() => {
      if (!abort.signal.aborted) setError('دریافت وضعیت همکاری ممکن نشد.')
    })
    return () => abort.abort()
  }, [request, loadAttempt])

  function reload() {
    setReady(false)
    setError('')
    setLoadAttempt(value => value + 1)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const businessName = name.trim()
    if (!ready || sending || !businessName) return
    const command = pending ?? { input: { businessName, expectedVersion: trade?.version ?? 0 }, key: `trade-${crypto.randomUUID()}` }
    setPending(command)
    setSending(true)
    setError('')
    try {
      const response = await request.forCurrentPrincipal()<CustomerTradeAccountResponse['data']>(path, {
        method: 'PUT',
        json: command.input,
        headers: { 'Idempotency-Key': command.key },
      })
      if (!response.data.trade || response.data.trade.status !== 'PENDING') throw new Error('Unconfirmed trade submission')
      setTrade(response.data.trade)
      setPending(null)
    } catch (cause) {
      if (cause instanceof AuthApiError && String(cause.code) === 'VERSION_CONFLICT') {
        setPending(null)
        reload()
      } else if (cause instanceof AuthApiError && cause.statusCode !== undefined && cause.statusCode < 500 && cause.statusCode !== 429 && String(cause.code) !== 'RETRYABLE_CONFLICT' && cause.code !== 'CONFLICT') {
        setPending(null)
        setError('درخواست همکاری پذیرفته نشد. اطلاعات حساب و نام کسب‌وکار را بررسی کنید.')
      } else {
        setError('ثبت درخواست تأیید نشد. همان درخواست را دوباره ارسال کنید.')
      }
    } finally {
      setSending(false)
    }
  }

  return <><section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6" aria-label="درخواست همکاری">
    {error && <p role="alert" className="mb-4 text-sm text-red-800">{error}</p>}
    {!ready && (error ? <button type="button" className={actionClass} onClick={reload}>تلاش دوباره</button> : <p role="status">در حال دریافت وضعیت همکاری…</p>)}
    {ready && trade && <p role="status" className="text-sm leading-8"><strong>{trade.businessName}</strong> · {labels[trade.status]}</p>}
    {ready && trade?.status !== 'PENDING' && trade?.status !== 'APPROVED' && <form data-help="trade-application-form" onSubmit={event => void submit(event)} className="max-w-lg space-y-3">
      <p className="text-sm leading-7 text-slate-700">برای بررسی حساب همکاری، نام کارگاه یا کسب‌وکار خود را وارد کنید.</p>
      <label className="block text-sm font-bold">نام کسب‌وکار
        <input value={name} maxLength={120} required disabled={sending || Boolean(pending)}
          onChange={event => setName(event.target.value)} className="mt-2 block min-h-11 w-full rounded-xl border border-slate-300 px-3" />
      </label>
      <button type="submit" data-help="trade-application-submit" className={actionClass} disabled={sending || !name.trim()}>
        {sending ? 'در حال ارسال…' : pending ? 'ارسال دوبارهٔ همان درخواست' : 'ثبت درخواست بررسی'}
      </button>
    </form>}
  </section>
    {ready && trade?.status === 'APPROVED' && <TradeQuickOrder request={request} />}
  </>
}
