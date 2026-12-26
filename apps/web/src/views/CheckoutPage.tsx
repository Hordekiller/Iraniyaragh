import { RedemptionOptions } from '../components/account/RedemptionOptions'
import { reportFunnelOrderSignal } from '../components/analytics/ecommerce'
import type { RedemptionOption, SalesSource } from '@iranyaragh/contracts'
import { readDeliveryDestination, rememberDeliveryDestination } from '../lib/delivery-destination'
import { readSalesSource } from '../lib/sales-source'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, MapPin, RefreshCw, ShieldCheck, Truck } from 'lucide-react'
import type { CheckoutAddress, DeliveryGeography, ShippingQuote } from '@iranyaragh/contracts'
import { useCart } from '../state/cart-context'
import { useAuth } from '../state/auth-context'
import type { CustomerAccount } from '@iranyaragh/contracts'
import { formatToman, toPersianDigits } from '../lib/format'
import { ROUTES } from '../lib/routes'
import { createCheckoutIdempotencyKey } from '../services/cart/idempotency'
import { commerceErrorMessage } from '../services/commerce/errors'
import type { CheckoutPreview } from '../services/commerce/types'
import {
  IRAN_PROVINCES,
  IRAN_PROVINCE_CODES,
  isValidIranMobile,
  isValidIranPostalCode,
  normalizeIranMobile,
  normalizeIranPostalCode,
} from '../lib/iran'
import { PrintableProforma } from '../components/checkout/PrintableProforma'
import { checkoutPreviewTotal, checkoutQuoteBreakdown, isCurrentCheckoutQuote } from '../lib/checkout-preview-total'
import { SessionRestoring } from '../components/account/AccountNavigation'
import { getCustomerAccount } from '../services/customer-account'
import { AuthApiError } from '../lib/auth/errors'

type FormState = {
  recipient: string
  mobile: string
  province: string
  city: string
  cityId?: string
  postalCode: string
  address: string
}
type FormErrors = Partial<Record<keyof FormState, string>>

const INITIAL_FORM: FormState = {
  recipient: '',
  mobile: '',
  province: '',
  city: '',
  postalCode: '',
  address: '',
}
const inputClass =
  'h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-950 outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 disabled:bg-slate-100'

// Read the live clock only from browser effects and event handlers.
function observeQuoteTime() {
  return Date.now()
}

export function CheckoutPage() {
  const auth = useAuth()
  if (auth.state.phase !== 'authenticated' && (!auth.restored || auth.state.restoring)) return <SessionRestoring />
  return <CheckoutContents key={`${auth.state.principal?.userId}:${auth.identityVersion}`} />
}

function CheckoutContents() {
  const { state, api, reload } = useCart()
  const auth = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState(INITIAL_FORM)
  const [errors, setErrors] = useState<FormErrors>({})
  const [previewSnapshot, setPreview] = useState<(CheckoutPreview & { address: CheckoutAddress; generation: number }) | null>(null)
  const [quoteClock, setQuoteClock] = useState(() => Date.now())
  const [selectedQuoteId, setSelectedQuoteId] = useState('')
  const [busy, setBusy] = useState<'preview' | 'create' | null>(null)
  const [error, setError] = useState<unknown | null>(null)
  const [savedAddresses, setSavedAddresses] = useState<CustomerAccount['addresses']>([])
  const [savedAddressesUnavailable, setSavedAddressesUnavailable] = useState(false)
  const [geography, setGeography] = useState<DeliveryGeography | null>(null)
  const [geographyFailed, setGeographyFailed] = useState(false)
  const [geographyReload, setGeographyReload] = useState(0)
  const [addressReload, setAddressReload] = useState(0)
  const [addressesLoading, setAddressesLoading] = useState(true)
  const checkoutKey = useRef<{ key: string; address: CheckoutAddress; quoteId: string; salesSource?: SalesSource; redemptionKey?: string } | null>(null)
  const submitting = useRef(false)
  const previewGeneration = useRef(0)
  const previewInFlight = useRef(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  useEffect(() => {
    if (auth.state.phase !== 'authenticated') return
    let active = true
    void getCustomerAccount(auth.request).then((account) => {
      if (active) { setSavedAddresses(account.addresses); setSavedAddressesUnavailable(false) }
    }).catch(() => {
      if (active) setSavedAddressesUnavailable(true)
    }).finally(() => { if (active) setAddressesLoading(false) })
    return () => { active = false }
  }, [auth.request, auth.state.phase, addressReload])

  useEffect(() => {
    if (auth.state.phase !== 'authenticated' || !api.getDeliveryGeography) return
    const abort = new AbortController()
    void api.getDeliveryGeography().then(result => {
      if (abort.signal.aborted) return
      // A late reference response can change the normalized destination of a pending preview.
      previewGeneration.current += 1
      setGeography(result)
      setGeographyFailed(false)
      if (!checkoutKey.current) {
        setPreview(null)
        setSelectedQuoteId('')
      }
      const remembered = readDeliveryDestination()
      if (remembered?.version !== result.version) return
      const province = result.provinces.find(row => row.id === remembered.provinceId)
      const city = province?.cities.find(row => row.id === remembered.cityId)
      const name = IRAN_PROVINCES.find(row => IRAN_PROVINCE_CODES[row] === province?.code)
      if (name && city) setForm(previous => previous.province || previous.city ? previous : { ...previous, province: name, city: city.name, cityId: city.id })
    }).catch(() => { if (!abort.signal.aborted) setGeographyFailed(true) })
    return () => abort.abort()
  }, [api, auth.state.phase, geographyReload])

  const matchingProvince = geography?.provinces.find(item =>
    item.code === IRAN_PROVINCE_CODES[form.province as keyof typeof IRAN_PROVINCE_CODES])
  const matchingCity = matchingProvince?.cities.find(item => item.id === form.cityId)

  const candidateQuote = previewSnapshot?.shipping.find((item) => item.quoteId === selectedQuoteId) ?? null
  const quoteCurrent = !!previewSnapshot && !!candidateQuote &&
    isCurrentCheckoutQuote(previewSnapshot.cart, candidateQuote, state.cart, quoteClock)
  // An unknown submission outcome must remain recoverable using its original request.
  const preview = quoteCurrent || unconfirmed || busy === 'create' ? previewSnapshot : null
  const quote = preview ? candidateQuote : null
  const lines = preview?.cart.lines ?? state.cart.lines
  const [choice, setChoice] = useState<{ option: RedemptionOption; quoteId: string }>()
  const selectedTier = choice && choice.quoteId === quote?.quoteId ? choice.option : undefined
  const quoteBreakdown = quote ? checkoutQuoteBreakdown(quote) : null

  useEffect(() => {
    if (!candidateQuote || unconfirmed) return
    const expiry = Date.parse(candidateQuote.expiresAt)
    if (!Number.isFinite(expiry) || expiry <= quoteClock) return
    const observeClock = () => setQuoteClock(observeQuoteTime())
    const timer = window.setTimeout(observeClock, Math.min(2_147_483_647, Math.max(0, expiry - observeQuoteTime())))
    window.addEventListener('focus', observeClock)
    document.addEventListener('visibilitychange', observeClock)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', observeClock)
      document.removeEventListener('visibilitychange', observeClock)
    }
  }, [candidateQuote, quoteClock, unconfirmed])

  if (auth.state.phase !== 'authenticated') {
    return (
      <Centered
        title="برای ادامه خرید، شماره موبایل را تأیید کنید"
        description="کالاهای سبد شما حفظ می‌شوند؛ پس از ورود سریع، سبد مهمان به حساب شما منتقل و مرحله آدرس باز می‌شود."
        action={
          <button type="button" onClick={auth.open} className={primaryButton}>
            ورود سریع با موبایل
          </button>
        }
      />
    )
  }
  if (state.phase === 'merging')
    return (
      <Centered
        title="در حال اتصال سبد به حساب شما"
        description="ادغام امن سبد فقط چند لحظه زمان می‌برد. این صفحه را نبندید."
        action={
          <span
            className={`${primaryButton} cursor-wait opacity-70`}
            role="status"
            aria-live="polite"
          >
            <RefreshCw
              size={17}
              className="animate-spin motion-reduce:animate-none"
            />{' '}
            در حال ادغام…
          </span>
        }
      />
    )
  if (state.phase === 'error')
    return (
      <Centered
        title="اتصال سبد کامل نشد"
        description={commerceErrorMessage(state.error)}
        action={
          <button
            type="button"
            onClick={() => void reload()}
            className={primaryButton}
          >
            <RefreshCw size={17} /> تلاش دوباره
          </button>
        }
      />
    )
  if (state.phase === 'idle' || state.phase === 'loading')
    return (
      <div
        role="status"
        aria-live="polite"
        className="mx-auto max-w-[1280px] px-4 py-20 text-center text-slate-500"
      >
        در حال بررسی سبد خرید…
      </div>
    )
  if (lines.length === 0)
    return (
      <Centered
        title="سبد خرید خالی است"
        description="برای ثبت سفارش، ابتدا یک تنوع موجود به سبد اضافه کنید."
        action={
          <div>
            <Link to={ROUTES.orders} className={primaryButton}>بررسی سفارش‌های ثبت‌شده</Link>
            <Link to={ROUTES.home} className={`${primaryButton} mr-2`}>بازگشت به فروشگاه</Link>
          </div>
        }
      />
    )

  function setField<K extends keyof FormState>(key: K, value: string) {
    if (checkoutKey.current) return
    previewGeneration.current += 1
    setForm((current) => ({ ...current, [key]: value, ...(key === 'province' ? { city: '', cityId: undefined } : {}) }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    setPreview(null)
    setSelectedQuoteId('')
    checkoutKey.current = null
  }

  function address(): CheckoutAddress {
    const province = form.province as keyof typeof IRAN_PROVINCE_CODES
    return {
      provinceCode: IRAN_PROVINCE_CODES[province],
      city: matchingCity?.name ?? form.city.trim(),
      ...(geography && matchingProvince && matchingCity ? {
        destination: { version: geography.version, provinceId: matchingProvince.id, cityId: matchingCity.id },
      } : {}),
      address: form.address.trim(),
      postalCode: normalizeIranPostalCode(form.postalCode),
      recipient: form.recipient.trim(),
      mobile: normalizeIranMobile(form.mobile),
    }
  }

  function selectSavedAddress(id: string) {
    const saved = savedAddresses.find((item) => item.id === id)
    if (!saved || checkoutKey.current) return
    previewGeneration.current += 1
    const province = IRAN_PROVINCES.find((name) => IRAN_PROVINCE_CODES[name] === saved.provinceCode) ?? ''
    setForm({
      recipient: saved.receiverName,
      mobile: normalizeIranMobile(saved.mobile),
      province,
      city: saved.city,
      postalCode: saved.postalCode ?? '',
      address: saved.addressLine,
    })
    setErrors({})
    setPreview(null)
    setSelectedQuoteId('')
    checkoutKey.current = null
  }

  async function handlePreview(event: React.FormEvent) {
    event.preventDefault()
    if (submitting.current || previewInFlight.current || busy || unconfirmed) return
    const next = validate(matchingCity ? { ...form, city: matchingCity.name } : form)
    if (matchingProvince && !matchingCity) next.city = 'شهر مقصد را از فهرست تأیید کنید.'
    setErrors(next)
    if (Object.values(next).some(Boolean)) return
    const generation = ++previewGeneration.current
    const requestedAddress = address()
    const stillCurrent = () => active.current && previewGeneration.current === generation
    previewInFlight.current = true
    setBusy('preview')
    setError(null)
    setPreview(null)
    setSelectedQuoteId('')
    checkoutKey.current = null
    try {
      const result = await api.previewCheckout(requestedAddress)
      if (!stillCurrent()) return
      if (result.cart.id !== state.cart.id || result.cart.version !== state.cart.version) {
        await reload().catch(() => undefined)
        if (!stillCurrent()) return
      }
      rememberDeliveryDestination(requestedAddress.destination)
      setQuoteClock(observeQuoteTime())
      setPreview({ ...result, address: requestedAddress, generation })
      setSelectedQuoteId(result.shipping[0]?.quoteId ?? '')
      checkoutKey.current = null
    } catch (cause) {
      if (!stillCurrent()) return
      if (cause instanceof AuthApiError && cause.code === 'SHIPPING_QUOTE_CHANGED' && form.cityId) {
        previewGeneration.current += 1
        setForm(current => ({ ...current, cityId: undefined }))
        setGeographyReload(value => value + 1)
      }
      setError(cause)
    } finally {
      previewInFlight.current = false
      if (active.current) setBusy(null)
    }
  }

  async function handleCreate() {
    if (busy || submitting.current) return
    if (!unconfirmed) {
      if (!preview || !quote || preview.generation !== previewGeneration.current) return
      if (!isCurrentCheckoutQuote(preview.cart, quote, state.cart, observeQuoteTime()) || state.pendingVariantIds.length > 0) {
        setQuoteClock(observeQuoteTime())
        return
      }
      checkoutKey.current ??= { key: createCheckoutIdempotencyKey(), address: preview.address, quoteId: quote.quoteId, salesSource: readSalesSource(), redemptionKey: selectedTier?.key }
    }
    const request = checkoutKey.current
    if (!request) return
    submitting.current = true
    setBusy('create')
    setError(null)
    try {
      const order = await api.createCheckout(
        request.address,
        request.quoteId,
        request.key,
        request.salesSource, request.redemptionKey,
      )
      if (active.current) void reportFunnelOrderSignal(auth.request, order.id, 'begin_checkout')
      setUnconfirmed(false)
      await reload().catch(() => undefined)
      if (!active.current) return
      void navigate(ROUTES.payment(order.id), { replace: true })
    } catch (cause) {
      setError(cause)
      const ambiguous = !(cause instanceof AuthApiError) ||
        ['NETWORK_ERROR', 'TIMEOUT', 'PARSE_ERROR', 'INTERNAL_ERROR'].includes(cause.code) || (cause.statusCode ?? 0) >= 500
      setUnconfirmed(ambiguous)
      if (!ambiguous) {
        checkoutKey.current = null
        setPreview(null)
        setSelectedQuoteId('')
        await reload().catch(() => undefined)
      }
    } finally {
      submitting.current = false
      setBusy(null)
    }
  }

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 lg:px-6 lg:py-10">
      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-950 text-amber-400">
          <MapPin size={21} />
        </div>
        <div>
          <p className="text-xs font-bold text-amber-700">مرحله ۲ از خرید</p>
          <h1 className="text-xl font-black text-slate-950">
            آدرس و روش ارسال
          </h1>
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <form
          onSubmit={handlePreview}
          noValidate
          className="rounded-[24px] border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          {Boolean(error) && (
            <div
              role="alert"
              aria-live="assertive"
              className="mb-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-800"
            >
              {unconfirmed
                ? 'نتیجه ثبت سفارش هنوز مشخص نیست. برای بازیابی، همین درخواست را دوباره بررسی کنید؛ نشانی و روش ارسال تا تعیین نتیجه تغییر نمی‌کنند. سفارش‌های حساب خود را هم بررسی کنید.'
                : commerceErrorMessage(error)}
              {unconfirmed && <Link to={ROUTES.orders} className="mr-2 underline">مشاهده سفارش‌ها</Link>}
            </div>
          )}
          <fieldset disabled={busy !== null || unconfirmed}>
            <section className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-4" aria-labelledby="saved-address-heading" data-help="checkout-saved-addresses">
              <h2 id="saved-address-heading" className="font-black text-slate-900">نشانی‌های ذخیره‌شده</h2>
              {addressesLoading ? <p className="mt-2 text-sm" role="status">در حال دریافت نشانی‌ها…</p> : savedAddressesUnavailable ? <div className="mt-2 text-sm text-slate-600">
                <p>دریافت دفتر نشانی ممکن نشد؛ نشانی را دستی وارد کنید یا دوباره تلاش کنید.</p>
                <button type="button" onClick={() => { setAddressesLoading(true); setAddressReload((value) => value + 1) }} className="mt-2 font-bold underline">دریافت دوباره نشانی‌ها</button>
              </div> : savedAddresses.length === 0 ? <p className="mt-2 text-sm text-slate-600">هنوز نشانی ذخیره نکرده‌اید؛ نشانی تحویل را در فرم زیر وارد کنید.</p> : <div className="mt-3 flex flex-wrap gap-2">
                {savedAddresses.map((saved) => <button key={saved.id} type="button" onClick={() => selectSavedAddress(saved.id)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-right text-sm hover:border-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
                  {saved.label || saved.receiverName} — {saved.provinceCode}، {saved.city}
                  {saved.isDefault && <span className="mr-2 text-xs font-bold text-amber-800">پیش‌فرض</span>}
                </button>)}
              </div>}
              <Link to={ROUTES.addresses} className="mt-3 inline-block text-sm font-bold text-amber-800 underline">مدیریت نشانی‌ها</Link>
            </section>
            <legend className="text-base font-black text-slate-950">
              مشخصات تحویل‌گیرنده
            </legend>
            <p className="mt-1 text-xs leading-6 text-slate-500">
              فقط اطلاعات لازم برای تحویل این سفارش دریافت می‌شود.
            </p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Field
                id="recipient"
                label="نام تحویل‌گیرنده"
                error={errors.recipient}
              >
                <input
                  id="recipient"
                  required
                  aria-required="true"
                  autoComplete="name"
                  value={form.recipient}
                  onChange={(event) =>
                    setField('recipient', event.target.value)
                  }
                  className={inputClass}
                  aria-invalid={Boolean(errors.recipient)}
                  aria-describedby={
                    errors.recipient ? 'recipient-error' : undefined
                  }
                />
              </Field>
              <Field id="mobile" label="شماره موبایل" error={errors.mobile}>
                <input
                  id="mobile"
                  required
                  aria-required="true"
                  dir="ltr"
                  inputMode="tel"
                  autoComplete="tel-national"
                  value={form.mobile}
                  onChange={(event) => setField('mobile', event.target.value)}
                  className={`${inputClass} text-right`}
                  aria-invalid={Boolean(errors.mobile)}
                  aria-describedby={errors.mobile ? 'mobile-error' : undefined}
                  placeholder="09123456789"
                />
              </Field>
              <Field id="province" label="استان" error={errors.province}>
                <select
                  id="province"
                  required
                  aria-required="true"
                  value={form.province}
                  onChange={(event) => setField('province', event.target.value)}
                  className={inputClass}
                  aria-invalid={Boolean(errors.province)}
                  aria-describedby={
                    errors.province ? 'province-error' : undefined
                  }
                >
                  <option value="">انتخاب استان</option>
                  {IRAN_PROVINCES.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="city" label="شهر" error={errors.city}>
                {matchingProvince ? <select id="city" required className={inputClass} aria-invalid={Boolean(errors.city)}
                  aria-describedby={errors.city ? 'city-error' : 'checkout-city-help'}
                  value={form.cityId ?? ''} onChange={(event) => setField('cityId', event.target.value)}>
                  <option value="">تأیید شهر مقصد</option>
                  {matchingProvince.cities.map(city => <option key={city.id} value={city.id}>{city.county ? `${city.name} — ${city.county}` : city.name}</option>)}
                </select> : (                <input
                  id="city"
                  required
                  aria-required="true"
                  autoComplete="address-level2"
                  value={form.city}
                  onChange={(event) => setField('city', event.target.value)}
                  className={inputClass}
                  aria-invalid={Boolean(errors.city)}
                  aria-describedby={errors.city ? 'city-error' : undefined}
                />)}
                {matchingProvince && !form.cityId && <p id="checkout-city-help" className="mt-1 text-xs text-slate-600">
                  {form.city ? `شهر نشانی ذخیره‌شده «${form.city}» است. شهر مقصد را از فهرست تأیید کنید.` : 'شهر را برای بررسی شرایط ارسال انتخاب کنید.'}
                </p>}
                {geographyFailed && <button type="button" className="mt-1 min-h-11 text-sm text-brand-900 underline"
                  onClick={() => setGeographyReload(retry => retry + 1)}>تلاش دوباره برای دریافت فهرست شهرها</button>}
              </Field>
              <Field id="postalCode" label="کد پستی" error={errors.postalCode}>
                <input
                  id="postalCode"
                  required
                  aria-required="true"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  value={form.postalCode}
                  onChange={(event) =>
                    setField('postalCode', event.target.value)
                  }
                  className={`${inputClass} text-right`}
                  aria-invalid={Boolean(errors.postalCode)}
                  aria-describedby={
                    errors.postalCode ? 'postalCode-error' : undefined
                  }
                />
              </Field>
              <div className="sm:col-span-2">
                <Field id="address" label="نشانی کامل" error={errors.address}>
                  <textarea
                    id="address"
                    required
                    aria-required="true"
                    autoComplete="street-address"
                    value={form.address}
                    onChange={(event) =>
                      setField('address', event.target.value)
                    }
                    rows={4}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
                    aria-invalid={Boolean(errors.address)}
                    aria-describedby={
                      errors.address ? 'address-error' : undefined
                    }
                  />
                </Field>
              </div>
            </div>
          </fieldset>
          <button
            type="submit"
            data-help="checkout-calc-shipping"
            disabled={busy !== null || unconfirmed}
            className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 font-black text-white hover:bg-black disabled:opacity-60 sm:w-auto sm:px-7"
          >
            <RefreshCw
              size={17}
              className={
                busy === 'preview'
                  ? 'animate-spin motion-reduce:animate-none'
                  : ''
              }
            />
            {busy === 'preview'
              ? 'در حال بررسی…'
              : previewSnapshot
                ? 'محاسبه دوباره'
                : 'محاسبه هزینه ارسال'}
          </button>

          {previewSnapshot && !preview && !unconfirmed && (
            <p role="alert" className="mt-3 text-sm font-bold text-amber-800">اعتبار پیش‌نمایش پایان یافته یا سبد تغییر کرده است. هزینه ارسال را دوباره محاسبه کنید.</p>
          )}
          {preview && (
            <fieldset disabled={busy !== null || unconfirmed} className="mt-7 border-t border-slate-200 pt-6" data-help="checkout-shipping">
              <legend className="text-base font-black text-slate-950">
                روش ارسال
              </legend>
              <div className="mt-3 space-y-3">
                {preview.shipping.map((item) => (
                  <ShippingOption
                    key={item.quoteId}
                    item={item}
                    checked={item.quoteId === quote?.quoteId}
                    onChange={() => {
                      setSelectedQuoteId(item.quoteId)
                      setQuoteClock(observeQuoteTime())
                      setChoice(undefined)
                      checkoutKey.current = null
                    }}
                  />
                ))}
              </div>
            </fieldset>
          )}
        </form>

        <aside>
          <div className="rounded-[24px] bg-slate-950 p-5 text-white shadow-xl lg:sticky lg:top-28">
            <p className="text-xs font-bold text-amber-400">
              خلاصه تأییدشده سمت سرور
            </p>
            <h2 className="mt-1 text-lg font-black">
              {toPersianDigits(
                lines.reduce((sum, line) => sum + line.quantity, 0),
              )}{' '}
              کالا
            </h2>
            <ul className="mt-4 max-h-52 space-y-2 overflow-auto border-y border-white/10 py-4 text-sm">
              {lines.map((line) => (
                <li
                  key={line.variantId}
                  className="flex justify-between gap-3 text-slate-300"
                >
                  <span className="line-clamp-1">{line.title}</span>
                  <span className="shrink-0">
                    × {toPersianDigits(line.quantity)}
                  </span>
                </li>
              ))}
            </ul>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between text-slate-300">
                <dt>جمع کالاها</dt>
                <dd className="font-bold text-white">
                  {formatToman(
                    (preview?.cart ?? state.cart).quote.subtotal.amount,
                  )}
                </dd>
              </div>
              <div className="flex justify-between text-slate-300">
                <dt>تعرفهٔ ارسال</dt>
                <dd className="font-bold text-white">
                  {quote ? formatToman(quote.amount.amount) : 'محاسبه نشده'}
                </dd>
              </div>
              {quoteBreakdown && quoteBreakdown.itemsDiscount > 0n && (
                <div className="flex justify-between text-emerald-300">
                  <dt>تخفیف کالا</dt>
                  <dd className="font-bold">− {formatToman(quoteBreakdown.itemsDiscount.toString())}</dd>
                </div>
              )}
              {quote?.tradeItemDiscount && (
                <div className="flex justify-between gap-2 text-xs text-emerald-800">
                  <dt>سهم همکاری از تخفیف کالا</dt>
                  <dd>{formatToman(quote.tradeItemDiscount.amount)}</dd>
                </div>
              )}
              {quoteBreakdown && quoteBreakdown.shippingDiscount > 0n && (
                <div className="flex justify-between text-emerald-300">
                  <dt>تخفیف ارسال</dt>
                  <dd className="font-bold">− {formatToman(quoteBreakdown.shippingDiscount.toString())}</dd>
                </div>
              )}
              {quote && (
                <div className="flex justify-between border-t border-white/10 pt-3 text-slate-300">
                  <dt>مبلغ قابل پرداخت (پیش‌نمایش)</dt>
                  <dd className="font-black text-white">
                    {formatToman(
                      selectedTier?.payableIrr ?? checkoutPreviewTotal(preview?.cart ?? state.cart, quote),
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-3 border-t border-white/10 pt-3 text-xs leading-6 text-slate-400">
              مبلغ نهایی پس از ثبت سفارش، مستقیماً از پاسخ سرور نمایش داده
              می‌شود.
            </p>
            <div className="mt-4 flex items-start gap-2 rounded-xl bg-white/5 p-3 text-xs leading-6 text-slate-300">
              <ShieldCheck
                className="mt-0.5 shrink-0 text-amber-400"
                size={16}
              />
              ثبت سفارش به معنی پرداخت نیست؛ پرداخت فقط پس از تأیید درگاه در
              سرور ثبت می‌شود.
            </div>
            <p className="mt-4 text-xs leading-7 text-slate-300">پیش از ثبت سفارش، <Link to={ROUTES.terms} className="font-bold text-white underline">قوانین و شرایط فروش</Link> و <Link to={ROUTES.privacy} className="font-bold text-white underline">حریم خصوصی</Link> را بررسی کنید.</p>
            {quote && !unconfirmed && <RedemptionOptions key={quote.quoteId} quoteId={quote.quoteId}
              selected={selectedTier?.key} disabled={busy !== null} onSelect={option => {
                if (!submitting.current && !checkoutKey.current) setChoice(option && { option, quoteId: quote.quoteId })
              }} />}
            {selectedTier && <p>مبلغ دقیق پس از کسر امتیاز {toPersianDigits(selectedTier.payableIrr)} ریال</p>}
            {preview && quote && !unconfirmed && !selectedTier && <PrintableProforma key={quote.quoteId} cart={preview.cart} quote={quote} currentCart={state.cart} />}
            <button
              type="button"
              data-help="checkout-place-order"
              onClick={() => void handleCreate()}
              disabled={busy !== null || (!unconfirmed && (!quoteCurrent || state.pendingVariantIds.length > 0))}
              className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-700 font-black text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check size={18} />
              {busy === 'create' ? 'در حال ثبت سفارش…' : unconfirmed ? 'بررسی دوباره ثبت سفارش' : 'ثبت سفارش'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}

function validate(form: FormState): FormErrors {
  const errors: FormErrors = {}
  if (form.recipient.trim().length < 2)
    errors.recipient = 'نام تحویل‌گیرنده را وارد کنید.'
  if (!isValidIranMobile(form.mobile))
    errors.mobile = 'شماره موبایل معتبر ۱۱ رقمی وارد کنید.'
  if (
    !IRAN_PROVINCES.includes(form.province as (typeof IRAN_PROVINCES)[number])
  )
    errors.province = 'استان را انتخاب کنید.'
  if (form.city.trim().length < 2) errors.city = 'نام شهر را وارد کنید.'
  if (!isValidIranPostalCode(form.postalCode))
    errors.postalCode = 'کد پستی معتبر ۱۰ رقمی وارد کنید.'
  if (form.address.trim().length < 10)
    errors.address = 'نشانی کامل باید حداقل ۱۰ کاراکتر باشد.'
  return errors
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string
  label: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-bold text-slate-700"
      >
        {label}
      </label>
      {children}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          aria-live="assertive"
          className="mt-1 text-xs font-bold text-red-700"
        >
          {error}
        </p>
      )}
    </div>
  )
}
function ShippingOption({
  item,
  checked,
  onChange,
}: {
  item: ShippingQuote
  checked: boolean
  onChange: () => void
}) {
  const { netShipping, shippingDiscount } = checkoutQuoteBreakdown(item)
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-4 ${checked ? 'border-amber-500 bg-amber-50' : 'border-slate-200'}`}
    >
      <input
        type="radio"
        name="shipping"
        checked={checked}
        onChange={onChange}
      />
      <Truck className="text-slate-700" size={20} />
      <span className="min-w-0 flex-1">
        <span className="block font-black text-slate-950">{item.title}</span>
        <span className="text-xs text-slate-500">
          اعتبار تا{' '}
          {new Date(item.expiresAt).toLocaleTimeString('fa-IR', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      </span>
      <span className="shrink-0 text-end text-sm">
        {shippingDiscount > 0n && <span className="block text-xs text-slate-600 line-through">{formatToman(item.amount.amount)}</span>}
        <span className={netShipping === 0n ? 'font-black text-green-800' : 'font-black text-amber-800'}>
          {netShipping === 0n ? 'ارسال رایگان' : formatToman(netShipping.toString())}
        </span>
      </span>
    </label>
  )
}
const primaryButton =
  'mx-auto mt-6 inline-flex h-11 items-center justify-center rounded-xl bg-slate-950 px-6 font-bold text-white hover:bg-black'
function Centered({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action: React.ReactNode
}) {
  return (
    <div className="mx-auto max-w-[620px] px-4 py-20 text-center">
      <h1 className="text-xl font-black text-slate-950">{title}</h1>
      <p className="mt-2 text-sm leading-7 text-slate-500">{description}</p>
      {action}
    </div>
  )
}
