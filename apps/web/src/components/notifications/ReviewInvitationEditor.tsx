'use client'

import { useEffect, useRef, useState } from 'react'
import type { ReviewInvitationConsentInput, ReviewInvitationPreference } from '@iranyaragh/contracts'
import { useAuth } from '../../state/auth-context'
import { AuthApiError } from '../../lib/auth/errors'

const PATH = '/api/v1/notifications/newsletter/review-invitations'
const BUTTON = 'min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'
type Command = ReviewInvitationConsentInput & { key: string }
function verified(value: ReviewInvitationPreference, newsletterGeneration: number) {
  if (!value || typeof value.consentVersion !== 'string' || !value.consentVersion ||
      typeof value.available !== 'boolean' || typeof value.enabled !== 'boolean' ||
      !Number.isSafeInteger(value.generation) || value.generation < 0 || value.newsletterGeneration !== newsletterGeneration)
    throw new Error('Invalid review invitation preference')
  return value
}

/** Mounted only for an active, verified SMS newsletter member. The request is
 * authenticated and scoped to the current principal, with an independent action. */
export function ReviewInvitationEditor({ initial, newsletterGeneration }: { initial: ReviewInvitationPreference; newsletterGeneration: number }) {
  const { request } = useAuth()
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL
  const [preference, setPreference] = useState<ReviewInvitationPreference | undefined>(() => verified(initial, newsletterGeneration))
  const [checked, setChecked] = useState(false)
  const [pending, setPending] = useState<Command>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [reload, setReload] = useState(0)
  const lifetime = useRef({ active: true })
  const running = useRef(false)
  useEffect(() => {
    const state = { active: true }
    lifetime.current = state
    if (!reload) return () => { state.active = false }
    void request.forCurrentPrincipal()<ReviewInvitationPreference>(PATH, { baseUrl, credentials: 'include' })
      .then(({ data }) => {
        if (!state.active) return
        setPreference(verified(data, newsletterGeneration))
        setChecked(false)
      }).catch(() => {
        if (state.active) setError('دریافت وضعیت پیامک ثبت نظر ممکن نشد.')
      })
    return () => { state.active = false }
  }, [baseUrl, newsletterGeneration, reload, request])

  async function submit(command: Command) {
    if (running.current) return
    running.current = true
    const state = lifetime.current
    setBusy(true); setError(''); setSaved(''); setPending(command)
    try {
      const { key, ...body } = command
      const { data } = await request.forCurrentPrincipal()<ReviewInvitationPreference>(PATH, {
        baseUrl, credentials: 'include', method: 'PUT', json: body, headers: { 'Idempotency-Key': key },
      })
      if (!state.active) return
      const confirmed = verified(data, newsletterGeneration)
      setPreference(confirmed); setPending(undefined); setChecked(false)
      if (confirmed.enabled === command.enabled) setSaved('ترجیح پیامک ثبت نظر شما ذخیره شد.')
      else setError('ترجیح درخواستی تأیید نشد. وضعیت تازه را دریافت کنید.')
    } catch (cause) {
      if (!state.active) return
      if (cause instanceof AuthApiError && cause.statusCode && cause.statusCode >= 400 && cause.statusCode < 500 && cause.statusCode !== 429) {
        setPending(undefined); setPreference(undefined); setChecked(false)
        setError('وضعیت یا رضایت شما تغییر کرده است. تنظیمات تازه را دریافت و دوباره تأیید کنید.')
      } else setError('نتیجهٔ درخواست تأیید نشد. همان درخواست را دوباره ارسال کنید یا وضعیت فعلی را بررسی کنید.')
    } finally {
      running.current = false
      if (state.active) setBusy(false)
    }
  }

  if (!error && !saved && (!preference || !preference.available && !preference.enabled)) return null
  return <section className="mt-4 border-t border-slate-200 pt-4" aria-label="دعوت پیامکی ثبت نظر">
    <h3 className="font-bold text-slate-900">دعوت به ثبت نظر خرید</h3>
    <p className="mt-1 text-sm leading-6 text-slate-600">اختیاری است و فقط برای خریدهای تحویل‌شده پس از اعلام رضایت ارسال می‌شود. ثبت نظر یا دریافت پیامک هیچ تأثیری در حقوق یا امتیاز خرید ندارد. لغو عضویت خبرنامه نیز این اجازه را لغو می‌کند.</p>
    {saved && <p role="status" className="mt-2 text-sm text-emerald-800">{saved}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
    {preference?.enabled && <button type="button" className={BUTTON + ' mt-2'} disabled={busy || !!pending}
      onClick={() => void submit({ key: `review-${crypto.randomUUID()}`, enabled: false, consentVersion: preference.consentVersion })}>لغو دعوت پیامکی ثبت نظر</button>}
    {preference && !preference.enabled && preference.available && <>
      <label className="mt-3 flex min-h-11 items-start gap-2 text-sm leading-6 text-slate-700">
        <input type="checkbox" className="mt-1.5 size-4 accent-brand-800" checked={checked} disabled={busy || !!pending} onChange={event => setChecked(event.target.checked)} />
        موافقم پس از تحویل خرید، لینک ثبت نظر دربارهٔ یکی از کالاهای همان سفارش به شمارهٔ تأییدشدهٔ من ارسال شود.
      </label>
      <button type="button" className={BUTTON + ' mt-2'} disabled={busy || !!pending || !checked}
        onClick={() => void submit({ key: `review-${crypto.randomUUID()}`, enabled: true, consentVersion: preference.consentVersion,
          expectedNewsletterGeneration: preference.newsletterGeneration, expectedGeneration: preference.generation })}>ثبت اجازهٔ دعوت پیامکی</button>
    </>}
    {pending && <button type="button" className={BUTTON + ' mt-3'} disabled={busy} onClick={() => void submit(pending)}>ارسال دوبارهٔ همان درخواست</button>}
    {error && <button type="button" className={BUTTON + ' mt-3 mr-2'} disabled={busy} onClick={() => {
      setPending(undefined); setPreference(undefined); setChecked(false); setError(''); setReload(value => value + 1)
    }}>دریافت وضعیت تازه</button>}
  </section>
}
