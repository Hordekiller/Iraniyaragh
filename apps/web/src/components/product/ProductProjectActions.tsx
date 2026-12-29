'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Ellipsis, ListChecks, Ruler, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MAX_CART_LINE_QUANTITY, type CreateCustomerProject, type CustomerProject, type CustomerProjectResponse, type CustomerProjectsResponse, type UpdateCustomerProject } from '@iranyaragh/contracts'
import { useHelperEnabled } from '../../lib/use-helper-enabled'
import { getHelperOpen, getServerHelperOpen, subscribeHelper } from '../../lib/help-tour-state'
import { AuthApiError } from '../../lib/auth/errors'
import { toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { initializeCustomerAccount } from '../../services/customer-account'
import { useAuth } from '../../state/auth-context'
import { CompareProductButton } from './CompareProducts'

type Props = {
  productName: string
  productSlug: string
  productImage?: string | null
  variantId?: string
  quantity: number
  hasGuide: boolean
}

type Write = { key: string; path: string; method: 'PUT' | 'POST'; json: CreateCustomerProject | UpdateCustomerProject; item: { variantId: string; quantity: number } }
const PROJECTS = '/api/v1/customers/me/projects'
const action = 'min-h-11 rounded-xl border border-slate-200 px-3 py-2 text-start font-bold text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-800 disabled:opacity-50'

export function ProductProjectActions(props: Props) {
  const { identityVersion } = useAuth()
  return <ProjectActions key={identityVersion} {...props} />
}

function ProjectActions({ productName, productSlug, productImage, variantId, quantity, hasGuide }: Props) {
  const auth = useAuth()
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const running = useRef(false)
  const restoreFocus = useRef(true)
  const [panel, setPanel] = useState<'actions' | 'lists' | null>(null)
  const [lists, setLists] = useState<CustomerProject[] | null>(null)
  const [selected, setSelected] = useState('')
  const [title, setTitle] = useState('')
  const [retryRead, setRetryRead] = useState(0)
  const [pending, setPending] = useState<Write | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState('')
  const opened = panel !== null
  const canSave = Boolean(variantId && Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_CART_LINE_QUANTITY)
  const isSignedIn = auth.state.phase === 'authenticated'
  const request = auth.request

  useEffect(() => {
    const node = dialog.current
    if (!opened || !node) return
    const opener = trigger.current
    node.showModal()
    return () => {
      if (node.open) node.close()
      if (restoreFocus.current && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opened])

  useEffect(() => {
    if (panel !== 'lists' || !isSignedIn) return
    let cancelled = false
    const scoped = request.forCurrentPrincipal()
    async function read() {
      try {
        return await scoped<CustomerProjectsResponse['data']>(PROJECTS)
      } catch (error) {
        if (cancelled || !(error instanceof AuthApiError && error.statusCode === 404 && error.code === 'NOT_FOUND')) throw error
        await initializeCustomerAccount(scoped)
        return scoped<CustomerProjectsResponse['data']>(PROJECTS)
      }
    }
    void read().then(result => {
      if (!cancelled) setLists(result.data.projects)
    }).catch(() => {
      if (!cancelled) setMessage('لیست‌ها دریافت نشدند. دوباره تلاش کنید.')
    })
    return () => { cancelled = true }
  }, [panel, isSignedIn, request, retryRead])

  function showLists() {
    if (!isSignedIn) {
      restoreFocus.current = false
      dialog.current?.close()
      setPanel(null)
      auth.open()
      return
    }
    setPanel('lists')
  }

  async function save() {
    if (running.current || !variantId || (!pending && !canSave) || !isSignedIn) return
    const list = lists?.find(item => item.id === selected)
    if (!pending && (selected ? !list : !title.trim())) return
    const entry = { variantId, quantity }
    const items = (list?.items ?? []).filter(row => row.variantId !== variantId)
      .map(row => ({ variantId: row.variantId, quantity: row.quantity }))
    const command: Write = pending ?? {
      key: `project-item-${crypto.randomUUID()}`,
      path: list ? `${PROJECTS}/${encodeURIComponent(list.id)}` : `${PROJECTS}/named`,
      method: list ? 'PUT' : 'POST',
      item: entry,
      json: list ? { title: list.title, expectedVersion: list.version, items: [...items, entry] }
        : { title: title.trim(), items: [entry] },
    }
    const scoped = request.forCurrentPrincipal()
    running.current = true
    setBusy(true)
    setPending(command)
    setMessage('')
    try {
      const result = await scoped<CustomerProjectResponse['data']>(command.path, {
        method: command.method, json: command.json, headers: { 'Idempotency-Key': command.key },
      })
      const project = result.data.project
      if (!project?.id || !project.items.some(row => row.variantId === command.item.variantId && row.quantity === command.item.quantity)) throw new Error('Unconfirmed project change')
      setLists(values => [project, ...(values ?? []).filter(row => row.id !== project.id)])
      setPending(null)
      setSaved(project.title)
    } catch (error) {
      if (error instanceof AuthApiError && error.code === 'STALE_VERSION') {
        setPending(null)
        setSelected('')
        setLists(null)
        setRetryRead(value => value + 1)
        setMessage('لیست تغییر کرده است. دوباره لیست موردنظر را انتخاب کنید.')
      } else if (error instanceof AuthApiError && error.code === 'CUSTOMER_PROJECT_LIMIT_REACHED') {
        setPending(null)
        setMessage('تعداد لیست‌های ذخیره‌شده به سقف مجاز رسیده است.')
      } else if (error instanceof AuthApiError && error.statusCode && error.statusCode < 500 && error.statusCode !== 409 && error.statusCode !== 429) {
        setPending(null)
        setMessage('این کالا در لیست ذخیره نشد. دوباره محصول و لیست را بررسی کنید.')
      } else {
        setMessage('نتیجهٔ ذخیره تأیید نشد. همان درخواست را دوباره بفرستید.')
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const helpOpen = useSyncExternalStore(subscribeHelper, getHelperOpen, getServerHelperOpen)
  const helpEnabled = useHelperEnabled()
  const close = () => { if (!busy) { dialog.current?.close(); setPanel(null) } }

  return <>
    <button ref={trigger} data-help="product-project-actions" type="button" aria-label="گزینه‌های محصول" aria-haspopup="dialog"
      className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-800"
      onClick={() => { restoreFocus.current = true; setSaved(''); setPanel(pending ? 'lists' : 'actions') }}><Ellipsis aria-hidden="true" size={22} /></button>
    {opened && <dialog ref={dialog} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close() }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-auto rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-900 backdrop:bg-slate-900/50 sm:inset-0 sm:m-auto sm:w-[calc(100%_-_2rem)] sm:max-w-md sm:rounded-2xl">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={heading} className="font-black">{panel === 'lists' ? 'افزودن به لیست خرید' : 'گزینه‌های محصول'}</h2>
        <button type="button" aria-label="بستن" onClick={close} disabled={busy} className={action}><X size={18} aria-hidden="true" /></button>
      </div>
      {helpEnabled && helpOpen && (!saved || panel === 'actions') && <ol className="mb-3 list-decimal space-y-1 rounded-xl bg-brand-50 py-3 ps-7 pe-3 text-xs leading-6 text-brand-950" aria-label="مراحل ذخیرهٔ این کالا">
        {panel === 'actions' ? <li>برای نگه داشتن همین مدل و تعداد، «افزودن به لیست خرید» را بزنید. اگر خواست ابتدا وارد حساب شوید.</li> : <>
          <li>مدل و تعداد بالای فرم را بررسی کنید.</li>
          <li>یک لیست انتخاب کنید یا «ایجاد لیست جدید» و نام مورد نظر را وارد کنید.</li>
          <li>«ذخیره در لیست» را بزنید. این کار کالا را به سبد اضافه نمی‌کند و خرید نیست.</li>
        </>}
      </ol>}
      {panel === 'actions' ? <div className="grid gap-2">
        <button type="button" disabled={!canSave} onClick={showLists} className={`${action} flex items-center gap-2 bg-blue-50`}>
          <ListChecks size={18} aria-hidden="true" /> افزودن به لیست خرید
        </button>
        <CompareProductButton slug={productSlug} name={productName} image={productImage ?? undefined} />
        {hasGuide && <a className={`${action} flex items-center gap-2`} href="#product-description-heading" onClick={() => { restoreFocus.current = false; close() }}><Ruler size={18} aria-hidden="true" /> راهنمای انتخاب و نصب</a>}
      </div> : saved ? <div className="space-y-3">
        <p role="status">کالا در لیست «{saved}» ذخیره شد.</p>
        <Link className={`${action} inline-flex`} to={ROUTES.projects} onClick={close}>مشاهدهٔ لیست‌های خرید</Link>
      </div> : <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save() }}>
        <p className="text-sm text-slate-600">{productName} · {toPersianDigits(pending?.item.quantity ?? quantity)} عدد</p>
        {message && <p role="alert" className="text-sm text-red-800">{message}</p>}
        {lists ? <>
          {lists.length > 0 && <label className="grid gap-1 text-sm font-bold">انتخاب لیست
            <select data-help="product-project-select" className={action} value={selected} disabled={busy || Boolean(pending)} onChange={event => setSelected(event.target.value)}>
              <option value="">ایجاد لیست جدید</option>
              {lists.map(list => <option key={list.id} value={list.id}>{list.title}</option>)}
            </select>
          </label>}
          {!selected && <label className="grid gap-1 text-sm font-bold">نام لیست جدید
            <input data-help="product-project-name" className={action} maxLength={100} disabled={busy || Boolean(pending)} value={title} onChange={event => setTitle(event.target.value)} />
          </label>}
          {lists.find(list => list.id === selected)?.items.some(row => row.variantId === variantId) && <p className="text-xs text-slate-600">تعداد همین مدل در لیست با تعداد جدید جایگزین می‌شود.</p>}
        </> : !message ? <p role="status" className="text-sm">در حال دریافت لیست‌ها…</p> :
          <button type="button" className={action} onClick={() => { setMessage(''); setRetryRead(value => value + 1) }}>دریافت دوبارهٔ لیست‌ها</button>}
        <button type="submit" data-help="product-project-save" className={`${action} bg-blue-900 text-white`} disabled={busy || (!pending && (!lists || (!selected && !title.trim())))}>
          {busy ? 'در حال ذخیره…' : pending ? 'ارسال دوبارهٔ همان درخواست' : 'ذخیره در لیست'}
        </button>
      </form>}
    </dialog>}
  </>
}
