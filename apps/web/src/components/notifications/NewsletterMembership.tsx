'use client'

import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../state/auth-context'
import type { NewsletterChannel, NewsletterConsentInput, NewsletterPreferences, NewsletterWelcomeOffer } from '@iranyaragh/contracts'
import { ReviewInvitationEditor } from './ReviewInvitationEditor'
import { AuthApiError } from '../../lib/auth/errors'

const PATH = '/api/v1/notifications/newsletter/me'
type Channel = NewsletterChannel
type Membership = NewsletterPreferences
type Command = NewsletterConsentInput & { key: string }
function validateMembership(value: Membership): Membership {
  if (!value || typeof value.consentVersion !== 'string' || !value.consentVersion ||
    ![value.channels?.sms, value.channels?.email].every(channel => channel &&
      typeof channel.available === 'boolean' && typeof channel.verified === 'boolean' && typeof channel.enabled === 'boolean' && Number.isSafeInteger(channel.generation) && channel.generation >= 0)) {
    throw new Error('Invalid membership response')
  }
  const review = value.reviewInvitations
  const validReview = review && typeof review.consentVersion === 'string' && !!review.consentVersion &&
    typeof review.available === 'boolean' && typeof review.enabled === 'boolean' &&
    Number.isSafeInteger(review.generation) && review.generation >= 0 && review.newsletterGeneration === value.channels.sms.generation
  return { ...value, reviewInvitations: validReview ? review : undefined, welcomeCoupon: validatedWelcomeOffer(value.welcomeCoupon, value.channels.sms) }
}
function validatedWelcomeOffer(value: unknown, sms: Membership['channels']['sms']): NewsletterWelcomeOffer | null {
  if (!value || typeof value !== 'object' || !sms.verified || !sms.available) return null
  const offer = value as NewsletterWelcomeOffer
  const money = (v: unknown, optional = false) =>
    (optional && v === null) || (typeof v === 'string' && /^(0|[1-9][0-9]{0,29})$/u.test(v))
  if (!['AVAILABLE', 'ISSUED'].includes(offer.status) || typeof offer.offerRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(offer.offerRevision) ||
    (offer.status === 'ISSUED' ? (!sms.enabled || typeof offer.code !== 'string' || !/^NW[0-9A-F]{38}$/u.test(offer.code)) : (sms.enabled || offer.code !== null)) ||
    !['FIXED_CART', 'PERCENTAGE'].includes(offer.kind) ||
    (offer.kind === 'FIXED_CART' ? (!money(offer.amountIrr) || offer.amountIrr === '0' || offer.percentBp !== null) :
      (offer.amountIrr !== null || !Number.isInteger(offer.percentBp) || offer.percentBp! < 1 || offer.percentBp! > 10000)) ||
    !money(offer.minOrderIrr, true) || !money(offer.maxOrderIrr, true) ||
    !money(offer.maxDiscountIrr) || offer.maxDiscountIrr === '0' ||
    !money(offer.campaignMaxDiscountIrr) || offer.campaignMaxDiscountIrr === '0' ||
    !Number.isSafeInteger(offer.maxRedemptions) || offer.maxRedemptions < 1 ||
    typeof offer.expiresAt !== 'string' || !Number.isFinite(Date.parse(offer.expiresAt)) ||
    typeof offer.firstPurchaseOnly !== 'boolean' || typeof offer.stackable !== 'boolean') return null
  if (BigInt(offer.maxDiscountIrr) * BigInt(offer.maxRedemptions) !== BigInt(offer.campaignMaxDiscountIrr)) return null
  return offer
}
const exactRial = (value: string) => new Intl.NumberFormat('fa-IR').format(BigInt(value)) + ' ریال'

function WelcomeOffer({ offer }: { offer: NewsletterWelcomeOffer }) {
  return <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-slate-900" aria-label="هدیه عضویت خبرنامه">
    <h3 className="font-black">{offer.status === 'ISSUED' ? 'کد هدیه عضویت شما' : 'پیشنهاد هدیه عضویت خبرنامه'}</h3>
    <p className="mt-2">{offer.kind === 'FIXED_CART' ? 'تخفیف ' + exactRial(offer.amountIrr!) :
      'تخفیف ' + new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 2 }).format(offer.percentBp! / 100) + ' درصد'}، تا سقف {exactRial(offer.maxDiscountIrr)}.</p>
    <ul className="mt-2 space-y-1 text-xs leading-6">
      <li>حداقل مبلغ کالاها: {offer.minOrderIrr === null ? 'بدون حداقل تعیین‌شده' : exactRial(offer.minOrderIrr)}</li>
      {offer.maxOrderIrr !== null && <li>حداکثر مبلغ کالاها: {exactRial(offer.maxOrderIrr)}</li>}
      <li>{offer.firstPurchaseOnly ? 'فقط اولین خرید واجد شرایط' : 'برای خرید واجد شرایط صاحب حساب'}؛ {offer.stackable ? 'امکان ترکیب فقط با پیشنهادهای قابل ترکیب، طبق قواعد سبد' : 'با سایر پیشنهادهای تخفیف ترکیب نمی‌شود'}</li>
      <li>پایان اعتبار: {new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' }).format(new Date(offer.expiresAt))}</li>
      <li>سقف کل استفادهٔ کمپین: {new Intl.NumberFormat('fa-IR').format(offer.maxRedemptions)} بار؛ حداکثر اسمی تخفیف کل کمپین: {exactRial(offer.campaignMaxDiscountIrr)}</li>
    </ul>
    {offer.status === 'ISSUED' && offer.code && <div className="mt-3 rounded-lg bg-white p-3">
      <bdi dir="ltr" className="block select-all break-all font-mono font-bold">{offer.code}</bdi>
      <p className="mt-2 text-xs">کد را کپی کرده و در بخش کد تخفیف سبد خرید وارد کنید. کد مخصوص همین حساب است.</p>
    </div>}
    <p className="mt-3 text-xs leading-6 text-slate-700">تخصیص و اعمال تخفیف قطعی نیست؛ ظرفیت باقی‌مانده، اعتبار، شرایط خرید و سایر تخفیف‌ها در زمان ثبت سفارش دوباره بررسی می‌شوند. عضویت و لغو آن اختیاری است.</p>
  </div>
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
        json: { channel: command.channel, enabled: command.enabled, consentVersion: command.consentVersion, ...(command.enabled ? { expectedGeneration: command.expectedGeneration, ...(command.expectedWelcomeOfferRevision ? { expectedWelcomeOfferRevision: command.expectedWelcomeOfferRevision } : {}) } : {}) },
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
    {membership && CHANNELS.filter(([channel, key]) => channel === 'SMS' || membership.channels[key].enabled).map(([channel, key, label]) => {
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
        </button> : channel === 'SMS' && current.available && current.verified ? <>
          <label className="mt-3 flex min-h-11 items-start gap-2 text-sm leading-6 text-slate-700">
            <input type="checkbox" className="mt-1.5 size-4 accent-brand-800" checked={!!reviewed[channel]} disabled={locked}
              onChange={event => setReviewed(previous => ({ ...previous, [channel]: event.target.checked }))} />
            با دریافت خبرهای محصولات، پیشنهادها و کمپین‌های فروشگاه به‌وسیلهٔ {label} موافقم. یادآوری سبد و اعلان قیمت یا موجودی فقط با انتخاب جداگانهٔ من برای هر مورد ارسال می‌شوند. هر زمان می‌توانم عضویت را لغو کنم.
          </label>
          <button type="button" className={BUTTON + ' mt-2'} disabled={locked || !reviewed[channel]}
            onClick={() => void submit({ key: `newsletter-${crypto.randomUUID()}`, channel, enabled: true, consentVersion: membership.consentVersion, expectedGeneration: current.generation, ...(membership.welcomeCoupon?.status === 'AVAILABLE' ? { expectedWelcomeOfferRevision: membership.welcomeCoupon.offerRevision } : {}) })}>
            ثبت عضویت {label}
          </button>
        </> : null}
      </div>
    })}
    {membership?.reviewInvitations && membership.channels.sms.enabled && membership.channels.sms.verified && !busy && !pending &&
      <ReviewInvitationEditor key={membership.channels.sms.generation} initial={membership.reviewInvitations} newsletterGeneration={membership.channels.sms.generation} />}
    {membership?.welcomeCoupon && !busy && !pending && <WelcomeOffer offer={membership.welcomeCoupon} />}
    {pending && <button type="button" className={BUTTON + ' mt-3'} disabled={busy} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</button>}
    {error && <button type="button" className={BUTTON + ' mt-3 mr-2'} disabled={busy || loading} onClick={() => {
      setPending(null); setMembership(undefined); setReviewed({}); setSaved(''); setError(''); setReload(revision => revision + 1)
    }}>دریافت دوبارهٔ وضعیت</button>}
  </section>
}
