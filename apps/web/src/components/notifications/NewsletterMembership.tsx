'use client'

import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../state/auth-context'
import { AuthApiError } from '../../lib/auth/errors'

const PATH = '/api/v1/notifications/newsletter/me'
type Channel = 'SMS' | 'EMAIL'
type ChannelState = { available: boolean; verified: boolean; enabled: boolean; generation: number }
type Membership = { consentVersion: string; channels: { sms: ChannelState; email: ChannelState } }
type Command = { key: string; channel: Channel; enabled: boolean; consentVersion: string; expectedGeneration?: number }
function validateMembership(value: Membership): Membership {
  if (!value || typeof value.consentVersion !== 'string' || !value.consentVersion ||
    ![value.channels?.sms, value.channels?.email].every(channel => channel &&
      typeof channel.available === 'boolean' && typeof channel.verified === 'boolean' && typeof channel.enabled === 'boolean' && Number.isSafeInteger(channel.generation) && channel.generation >= 0)) {
    throw new Error('Invalid membership response')
  }
  return value
}
const CHANNELS = [['SMS', 'sms', 'پیامک'], ['EMAIL', 'email', 'ایمیل']] as const
const BUTTON = 'min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'

export function NewsletterMembership() {
  const { identityVersion, state } = useAuth()
  if (state.phase !== 'authenticated' || process.env.NEXT_PUBLIC_FIXTURE_AUTH === 'true') return null
  return <MembershipEditor key={identityVersion} />
}

function MembershipEditor() {
  const { request } = useAuth()
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  const [membership, setMembership] = useState<Membership>()
  const [reviewed, setReviewed] = useState<Partial<Record<Channel, boolean>>>({})
  const [pending, setPending] = useState<Command | null>(null)
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const running = useRef(false)
  const lifetime = useRef({ alive: true })

  useEffect(() => {
    const generation = { alive: true }
    lifetime.current = generation
    void request.forCurrentPrincipal()<Membership>(PATH, { baseUrl, credentials: 'include' })
      .then(({ data }) => {
        if (!generation.alive) return
        setMembership(validateMembership(data))
        setReviewed({})
      }).catch(() => {
        if (!generation.alive) return
        setMembership(undefined)
        setError('دریافت وضعیت عضویت امکان‌پذیر نشد.')
      })
    return () => { generation.alive = false }
  }, [baseUrl, reload, request])

  async function submit(command: Command) {
    if (running.current) return
    const generation = lifetime.current
    running.current = true
    setBusy(true)
    setPending(command)
    setError('')
    setSaved('')
    try {
      const { data } = await request.forCurrentPrincipal()<Membership>(PATH, {
        baseUrl, credentials: 'include', method: 'PUT',
        json: { channel: command.channel, enabled: command.enabled, consentVersion: command.consentVersion, ...(command.enabled ? { expectedGeneration: command.expectedGeneration } : {}) },
        headers: { 'Idempotency-Key': command.key },
      })
      if (!generation.alive) return
      setMembership(validateMembership(data))
      setReviewed({})
      setPending(null)
      const channel = data.channels[command.channel === 'SMS' ? 'sms' : 'email']
      if (channel.enabled === command.enabled && (!command.enabled || channel.verified)) {
        setSaved(command.enabled ? 'عضویت شما در خبرنامه ثبت شد.' : 'لغو عضویت شما ثبت شد.')
      } else {
        setError('وضعیت درخواستی تأیید نشد. وضعیت عضویت را دوباره دریافت کنید.')
      }
    } catch (cause) {
      if (!generation.alive) return
      // A definitive client rejection requires fresh server consent/version.
      // Ambiguous outcomes keep the exact command; never report optimistic success.
      if (command.enabled && cause instanceof AuthApiError && cause.statusCode === 409) {
        setPending(null)
        setMembership(undefined)
        setReviewed({})
        setError('وضعیت عضویت تغییر کرده است. اطلاعات تازه را دریافت کنید و برای عضویت، رضایت خود را دوباره اعلام کنید.')
      } else if (cause instanceof AuthApiError && cause.statusCode && cause.statusCode < 500 && cause.statusCode !== 429 && cause.statusCode !== 409) {
        setPending(null)
        setMembership(undefined)
        setReviewed({})
        setError('درخواست پذیرفته نشد. وضعیت عضویت را دوباره دریافت کنید.')
      } else {
        setError('نتیجهٔ درخواست تأیید نشد. همان درخواست را دوباره ارسال کنید یا وضعیت فعلی را بررسی کنید.')
      }
    } finally {
      running.current = false
      if (generation.alive) setBusy(false)
    }
  }

  const loading = !membership && !error
  const locked = busy || loading || !!pending
  return <section className="my-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-label="عضویت در خبرنامه">
    <h2 className="text-base font-black text-slate-900">خبرنامه و پیام‌های فروشگاه</h2>
    <p className="mt-2 text-sm leading-6 text-slate-600">
      عضویت اختیاری است و فقط از مقصد تأییدشدهٔ حساب شما استفاده می‌شود. پیام‌های ضروری سفارش و رهگیری مستقل از خبرنامه‌اند.
    </p>
    {loading && <p role="status" className="mt-3 text-sm text-slate-600">در حال دریافت وضعیت عضویت…</p>}
    {saved && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{saved}</p>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-900">{error}</p>}
    {membership && CHANNELS.map(([channel, key, label]) => {
      const current = membership.channels[key]
      const enabled = current.enabled
      return <div key={channel} className="mt-4 border-t border-slate-200 pt-4">
        <h3 className="font-bold text-slate-900">{label}</h3>
        <p className="mt-1 text-xs text-slate-600">
          {enabled ? 'عضویت ثبت شده' : 'عضویت غیرفعال'}
          {!current.available && ' · سرویس ارسال هنوز فعال نیست'}
          {current.available && !current.verified && ' · مقصد این کانال هنوز تأیید نشده است'}
        </p>
        {enabled ? <button type="button" className={BUTTON + ' mt-3'} disabled={locked}
          onClick={() => void submit({ key: `newsletter-${crypto.randomUUID()}`, channel, enabled: false, consentVersion: membership.consentVersion })}>
          لغو عضویت {label}
        </button> : current.available && current.verified ? <>
          <label className="mt-3 flex min-h-11 items-start gap-2 text-sm leading-6 text-slate-700">
            <input type="checkbox" className="mt-1.5 size-4 accent-brand-800" checked={!!reviewed[channel]} disabled={locked}
              onChange={event => setReviewed(previous => ({ ...previous, [channel]: event.target.checked }))} />
            با دریافت خبرهای محصولات، پیشنهادها و کمپین‌های فروشگاه به‌وسیلهٔ {label} موافقم. یادآوری سبد و اعلان قیمت یا موجودی فقط با انتخاب جداگانهٔ من برای هر مورد ارسال می‌شوند. هر زمان می‌توانم عضویت را لغو کنم.
          </label>
          <button type="button" className={BUTTON + ' mt-2'} disabled={locked || !reviewed[channel]}
            onClick={() => void submit({ key: `newsletter-${crypto.randomUUID()}`, channel, enabled: true, consentVersion: membership.consentVersion, expectedGeneration: current.generation })}>
            ثبت عضویت {label}
          </button>
        </> : null}
      </div>
    })}
    {pending && <button type="button" className={BUTTON + ' mt-3'} disabled={busy} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</button>}
    {error && <button type="button" className={BUTTON + ' mt-3 mr-2'} disabled={busy || loading} onClick={() => {
      setPending(null); setMembership(undefined); setReviewed({}); setSaved(''); setError(''); setReload(revision => revision + 1)
    }}>دریافت دوبارهٔ وضعیت</button>}
  </section>
}
