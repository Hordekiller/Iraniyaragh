import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  MAX_CART_LINE_QUANTITY, type CartResponse, type CustomerProject, type CustomerProjectResponse,
  type CreateCustomerProject, type CustomerProjectsResponse, type DuplicateCustomerProject, type SaveCustomerProject, type UpdateCustomerProject,
} from '@iranyaragh/contracts'
import { useCommerceEstimate } from '../components/commerce/useCommerceEstimate'
import { AccountNavigation, SessionRestoring } from '../components/account/AccountNavigation'
import { AuthApiError } from '../lib/auth/errors'
import { formatToman, toPersianDigits } from '../lib/format'
import { ROUTES } from '../lib/routes'
import { variantUrl } from '../services/catalog/variants'
import { commerceErrorMessage } from '../services/commerce/errors'
import { initializeCustomerAccount } from '../services/customer-account'
import { useAuth, type AuthenticatedJsonRequest } from '../state/auth-context'
import { useCart } from '../state/cart-context'

const endpoint = '/api/v1/customers/me/projects'
const button = 'inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-4 text-sm font-bold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50'
type Action =
  | { kind: 'save'; input: SaveCustomerProject }
  | { kind: 'create'; input: CreateCustomerProject }
  | { kind: 'duplicate'; id: string; input: DuplicateCustomerProject }
  | { kind: 'edit'; id: string; input: UpdateCustomerProject }
  | { kind: 'remove' | 'cart'; id: string; input: { expectedVersion: number } }

export function ProjectListsPage() {
  const { state, restored, request, open, identityVersion } = useAuth()
  if (state.phase !== 'authenticated' && (!restored || state.restoring)) return <SessionRestoring />
  return <div className="mx-auto max-w-[1040px] px-4 py-7 lg:px-6">
    <h1 className="text-2xl font-black">لیست خرید پروژه‌ها</h1>
    {state.phase === 'authenticated' ? <>
      <AccountNavigation />
      <ProjectLists key={identityVersion} request={request} />
    </> : <button type="button" className={`${button} mt-5`} onClick={open}>ورود به حساب کاربری</button>}
  </div>
}

function ProjectLists({ request }: { request: AuthenticatedJsonRequest }) {
  const cart = useCart()
  const [projects, setProjects] = useState<CustomerProject[] | null>(null)
  const [name, setName] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [reload, setReload] = useState(0)
  const [pending, setPending] = useState<{ action: Action; key: string } | null>(null)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmedCart, setConfirmedCart] = useState(false)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const review = projects?.find(project => project.id === reviewId)
  const quote = useCommerceEstimate(review && canAddToCart(cart.state, review) ? {
    lines: review.items.map(({ variantId, quantity }) => ({ variantId, quantity })),
  } : null, review ? `project-${review.id}-${review.version}` : undefined)

  const [editing, setEditing] = useState<CustomerProject | null>(null)
  const [duplicate, setDuplicate] = useState<{ id: string; title: string } | null>(null)
  const [removing, setRemoving] = useState<CustomerProject | null>(null)

  useEffect(() => {
    let cancelled = false
    const scoped = request.forCurrentPrincipal()
    async function load() {
      try {
        return await scoped<CustomerProjectsResponse['data']>(endpoint)
      } catch (cause) {
        if (cancelled || !(cause instanceof AuthApiError && cause.statusCode === 404)) throw cause
        await initializeCustomerAccount(scoped)
        return scoped<CustomerProjectsResponse['data']>(endpoint)
      }
    }
    void load().then(response => {
      if (!cancelled) setProjects(response.data.projects)
    }).catch(() => {
      if (!cancelled) setError('دریافت لیست پروژه‌ها ممکن نشد.')
    })
    return () => { cancelled = true }
  }, [request, reload])

  function loadLatest() {
    setError('')
    setEditing(null)
    setRemoving(null)
    setDuplicate(null)
    setReviewId(null)
    setProjects(null)
    setReload(value => value + 1)
  }

  async function run(action: Action) {
    if (running.current) return
    running.current = true
    const command = pending ?? { action, key: `project-${crypto.randomUUID()}` }
    setPending(command)
    setBusy(true)
    setError('')
    setConfirmedCart(false)
    const scoped = request.forCurrentPrincipal()
    const data = command.action
    const headers = { 'Idempotency-Key': command.key }
    try {
      if (data.kind === 'save' || data.kind === 'create' || data.kind === 'edit' || data.kind === 'duplicate') {
        const response = await scoped<CustomerProjectResponse['data']>(
          data.kind === 'save' ? endpoint : data.kind === 'create' ? `${endpoint}/named` : `${endpoint}/${encodeURIComponent(data.id)}${data.kind === 'duplicate' ? '/duplicate' : ''}`,
          { method: data.kind === 'edit' ? 'PUT' : 'POST', json: data.input, headers },
        )
        const project = response.data.project
        if (!project?.id) throw new Error('Unconfirmed project save')
        setProjects(items => [project, ...(items ?? []).filter(item => item.id !== project.id)])
        setEditing(null)
        setDuplicate(null)
        if (data.kind === 'save') setName('')
        if (data.kind === 'create') { setNewTitle(''); setCreating(false) }
      } else if (data.kind === 'remove') {
        const response = await scoped<{ id: string }>(`${endpoint}/${encodeURIComponent(data.id)}`, { method: 'DELETE', json: data.input, headers })
        if (response.data.id !== data.id) throw new Error('Unconfirmed project removal')
        setProjects(items => items?.filter(item => item.id !== data.id) ?? [])
        setRemoving(null)
      } else {
        const response = await scoped<CartResponse['data']>(`${endpoint}/${encodeURIComponent(data.id)}/cart`, { method: 'POST', json: data.input, headers })
        if (!response.data.cart.id) throw new Error('Unconfirmed cart update')
        await cart.reload()
        setConfirmedCart(true)
        setReviewId(null)
      }
      setPending(null)
    } catch (cause) {
      if (cause instanceof AuthApiError && cause.code === 'STALE_VERSION') {
        setPending(null)
        loadLatest()
        if (data.kind === 'save') await cart.reload()
      } else if (cause instanceof AuthApiError && cause.code === 'CUSTOMER_PROJECT_LIMIT_REACHED') {
        setPending(null)
        setError('حداکثر تعداد پروژه‌های ذخیره‌شده پر شده است. برای ذخیرهٔ پروژهٔ جدید یکی از لیست‌ها را حذف کنید.')
      } else if (cause instanceof AuthApiError && cause.statusCode !== undefined && cause.statusCode < 500 && cause.statusCode !== 409 && cause.statusCode !== 429) {
        setPending(null)
        setError(commerceErrorMessage(cause))
      } else {
        setError('نتیجهٔ درخواست تأیید نشد. همان درخواست را دوباره ارسال کنید.')
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const canSave = cart.state.owner === 'customer' && cart.state.phase === 'ready' && cart.state.cart.lines.length > 0
  const frozen = busy || Boolean(pending)

  return <div className="space-y-5">
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {pending && <button type="button" className={button} disabled={busy} onClick={() => void run(pending.action)}>ارسال دوبارهٔ همان درخواست</button>}
    {confirmedCart && <p role="status" className="text-sm text-emerald-800">اقلام پروژه به سبد اضافه شدند. <Link data-help="project-open-cart" to={ROUTES.cart} className="font-bold underline">مشاهده سبد خرید</Link></p>}
    <section className="rounded-2xl border border-blue-100 bg-blue-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-black text-slate-950">لیست‌های خرید من</h2>
          <p className="mt-1 text-sm text-slate-700">مدل و تعداد قطعات هر پروژه را ذخیره کنید و برای خرید بعدی دوباره به سبد بفرستید.</p>
        </div>
        <button type="button" className={`${button} bg-white`} data-help="project-create" disabled={frozen} onClick={() => setCreating(value => !value)}>لیست جدید</button>
      </div>
      {creating && <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        if (!frozen && newTitle.trim()) void run({ kind: 'create', input: { title: newTitle.trim(), items: [] } })
      }}>
        <label className="text-sm font-bold">نام لیست جدید
          <input data-help="project-create-name" value={newTitle} maxLength={100} required disabled={frozen} onChange={event => setNewTitle(event.target.value)} className="mt-1 block min-h-11 rounded-lg border border-slate-300 bg-white px-3" />
        </label>
        <button type="submit" className={`${button} bg-blue-900 text-white`} data-help="project-create-submit" disabled={frozen || !newTitle.trim()}>ساخت لیست</button>
      </form>}
    </section>
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="font-black">ذخیرهٔ سبد به‌عنوان پروژه</h2>
      {canSave ? <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault()
        if (!frozen && name.trim()) void run({ kind: 'save', input: { title: name.trim(), cartVersion: cart.state.cart.version } })
      }}>
        <label className="text-sm font-bold">نام پروژه
          <input data-help="project-save-name" value={name} maxLength={100} required disabled={frozen} onChange={event => setName(event.target.value)} className="mt-1 block min-h-11 rounded-lg border border-slate-300 px-3" />
        </label>
        <button type="submit" className={button} data-help="project-save-submit" disabled={frozen || !name.trim()}>ذخیرهٔ اقلام سبد</button>
      </form> : <p className="mt-2 text-sm leading-7 text-slate-700">برای ذخیرهٔ پروژه، ابتدا کالاهای آن را به <Link to={ROUTES.cart} className="font-bold underline">سبد خرید</Link> اضافه کنید.</p>}
    </section>
    {projects ? <>
      {projects.length === 0 && <p className="text-sm text-slate-700">لیست پروژه‌ای ذخیره نشده است.</p>}
      {projects.map(project => <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5" key={project.id}>
        {editing?.id === project.id ? <form className="space-y-3" onSubmit={event => {
          event.preventDefault()
          if (!frozen && editing.title.trim()) void run({ kind: 'edit', id: project.id, input: {
            title: editing.title.trim(), expectedVersion: project.version, items: editing.items.map(({ variantId, quantity }) => ({ variantId, quantity })),
          } })
        }}>
          <label className="block text-sm font-bold">نام پروژه
            <input className="mt-1 block min-h-11 rounded-lg border border-slate-300 px-3" value={editing.title} maxLength={100}
              onChange={event => setEditing({ ...editing, title: event.target.value })} disabled={frozen} required />
          </label>
          <ul className="space-y-2">
            {editing.items.map(item => <li key={item.variantId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <label className="flex items-center gap-2">{item.title}
                <input type="number" min={1} max={MAX_CART_LINE_QUANTITY} step={1} required
                  data-help="project-edit-quantity" aria-label={`تعداد ${item.title}`} value={item.quantity || ''} disabled={frozen}
                  className="min-h-11 w-20 rounded-lg border border-slate-300 px-2" onChange={event => setEditing({ ...editing, items: editing.items.map(line => line.variantId === item.variantId ? { ...line, quantity: Number(event.target.value) } : line) })} />
              </label>
              <button type="button" className={button} disabled={frozen} aria-label={`حذف ${item.title} از لیست`}
                onClick={() => setEditing({ ...editing, items: editing.items.filter(line => line.variantId !== item.variantId) })}>حذف کالا</button>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={button} data-help="project-edit-save" disabled={frozen}>ذخیرهٔ تغییرات</button>
            <button type="button" className={button} onClick={() => setEditing(null)} disabled={frozen}>انصراف</button>
          </div>
        </form> : <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 data-help="project-saved-heading" className="font-black text-slate-950">{project.title}</h2>
            <span className="text-xs text-slate-600">{toPersianDigits(project.items.length)} ردیف کالا</span>
          </div>
          {project.items.length === 0 && <p className="text-xs text-slate-700">از گزینه‌های صفحهٔ محصول، مدل و تعداد را به این لیست اضافه کنید.</p>}
          <ul className="divide-y divide-slate-100 rounded-xl bg-slate-50 px-3 text-sm">
            {project.items.map(item => <li key={item.variantId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              {item.productSlug ? <Link to={variantUrl(ROUTES.product(item.productSlug), item.variantId)} className="underline">{item.title}</Link> : <span>{item.title} · غیرفعال</span>}
              <span>{toPersianDigits(item.quantity)} عدد</span>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${button} bg-blue-900 text-white`} disabled={frozen || !canAddToCart(cart.state, project)} data-help="project-review" aria-expanded={reviewId === project.id}
              onClick={() => setReviewId(value => value === project.id ? null : project.id)}>بررسی برای خرید مجدد</button>
            <span className="self-center text-xs text-slate-600">قیمت و موجودی در سبد بررسی می‌شود؛ لیست بعد از خرید باقی می‌ماند.</span>
            <button type="button" className={button} disabled={frozen} data-help="project-edit" onClick={() => { setRemoving(null); setDuplicate(null); setEditing(project) }}>ویرایش لیست</button>
            <button type="button" data-help="project-duplicate" className={button} disabled={frozen} onClick={() => { setRemoving(null); setDuplicate({ id: project.id, title: '' }) }}>تکثیر لیست</button>
            <button type="button" className={button} disabled={frozen} onClick={() => { setDuplicate(null); setRemoving(project) }}>حذف لیست</button>
          </div>
          {reviewId === project.id && <section data-help="project-quote" aria-label="بررسی خرید مجدد" className="space-y-2 rounded-xl border border-blue-100 bg-blue-50 p-3">
            <p aria-live="polite" className="text-sm font-bold">
              {quote.value ? <>برآورد اقلام لیست، بدون ارسال: {formatToman(quote.value.promotion.payable.amount)}</>
                : quote.pending ? 'در حال دریافت برآورد قیمت…' : 'برآورد قیمت در دسترس نیست؛ قیمت قطعی در سبد بررسی می‌شود.'}
            </p>
            <p className="text-xs text-slate-700">افزودن اقلام، خرید را ثبت نمی‌کند. قیمت و موجودی نهایی را در سبد ببینید.</p>
            <button type="button" className={`${button} bg-white`} disabled={frozen || !canAddToCart(cart.state, project)} data-help="project-add-cart" onClick={() => void run({ kind: 'cart', id: project.id, input: { expectedVersion: project.version } })}>افزودن اقلام به سبد</button>
          </section>}
          {duplicate?.id === project.id && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault()
            if (!frozen && duplicate.title.trim()) void run({ kind: 'duplicate', id: project.id, input: { title: duplicate.title.trim(), expectedVersion: project.version } })
          }}>
            <label className="min-w-0 text-sm font-bold"><span>نام لیست جدید</span>
              <input className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3" value={duplicate.title} maxLength={100}
                required disabled={frozen} onChange={event => setDuplicate({ ...duplicate, title: event.target.value })} />
            </label>
            <button type="submit" className={button} disabled={frozen || !duplicate.title.trim()}>ایجاد نسخهٔ جدید</button>
            <button type="button" className={button} disabled={frozen} onClick={() => setDuplicate(null)}>انصراف</button>
          </form>}
          {removing?.id === project.id && <div className="flex flex-wrap items-center gap-2">
            <p>لیست «{project.title}» حذف شود؟</p>
            <button type="button" className={button} disabled={frozen} onClick={() => void run({ kind: 'remove', id: project.id, input: { expectedVersion: project.version } })}>تأیید حذف</button>
            <button type="button" className={button} disabled={frozen} onClick={() => setRemoving(null)}>انصراف</button>
          </div>}
        </>}
      </section>)}
    </> : error ? <button type="button" className={button} onClick={loadLatest}>تلاش دوباره</button> : <p role="status">در حال دریافت لیست‌ها…</p>}
  </div>
}

function canAddToCart(state: ReturnType<typeof useCart>['state'], project: CustomerProject) {
  return state.owner === 'customer' && state.phase === 'ready' && project.items.length > 0 && project.items.every(item => Boolean(item.productSlug))
}
