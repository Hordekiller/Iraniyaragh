'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CircleHelp, Maximize2, Minimize2, X } from 'lucide-react'
import { guideForPath, HELP_TASKS, LOGIN_GUIDES, STAGES, type GuideItem, type HelpContext, type PageGuide } from '../../lib/help-pages'
import { getHelpRequest, getHelperCompact, getHelperOpen, getServerHelpRequest, getServerHelperCompact, getServerHelperOpen, getServerTourState, getTourState, setHelperCompact, setHelperOpen, subscribeCompact, subscribeHelper, subscribeRequest, subscribeTour } from '../../lib/help-tour-state'
import { firstVisible, useTargetBox } from '../../lib/use-target-box'
import { ROUTES } from '../../lib/routes'
import { useHelperEnabled } from '../../lib/use-helper-enabled'
import { useAuth } from '../../state/auth-context'
import { useCart } from '../../state/cart-context'

type LoginPhase = 'mobile' | 'code' | null

// Reserve usable reading and control space before docking around a target.
const MIN_PANEL_HEIGHT = 160
const SPOTLIGHT_GAP = 8
const SAFE_MARGIN = 16

/** The sign-in dialog covers the page, so the helper follows whichever of its two steps is showing. */
function useLoginPhase(suspended: boolean): LoginPhase {
  const [phase, setPhase] = useState<LoginPhase>(null)
  useEffect(() => {
    if (suspended) return
    const read = () => setPhase(firstVisible('#login-otp-code') ? 'code' : firstVisible('#login-mobile') ? 'mobile' : null)
    read()
    const timer = window.setInterval(read, 300)
    return () => window.clearInterval(timer)
  }, [suspended])
  return phase
}

const resolve = (value: string | ((ctx: HelpContext) => string), ctx: HelpContext) => typeof value === 'function' ? value(ctx) : value

/**
 * Follows the customer through the whole purchase: on every page the floating button
 * explains that page and highlights its real buttons, and it keeps following when the
 * customer moves to the next page. It never clicks or submits anything.
 */
export function PageHelper({ suspended = false }: { suspended?: boolean } = {}) {
  const open = useSyncExternalStore(subscribeHelper, getHelperOpen, getServerHelperOpen)
  const compact = useSyncExternalStore(subscribeCompact, getHelperCompact, getServerHelperCompact)
  const helpRequest = useSyncExternalStore(subscribeRequest, getHelpRequest, getServerHelpRequest)
  const [showTasks, setShowTasks] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const wasSuspended = useRef(suspended)
  const [handledRequest, setHandledRequest] = useState(helpRequest?.nonce ?? 0)
  const tourActive = useSyncExternalStore(subscribeTour, getTourState, getServerTourState) !== null
  const enabled = useHelperEnabled()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const auth = useAuth()
  const { state: cart } = useCart()
  const loginPhase = useLoginPhase(suspended || !enabled || !open || tourActive)
  const ctx: HelpContext = { signedIn: auth.state.phase === 'authenticated', cartCount: cart.cart.lines.reduce((sum, line) => sum + line.quantity, 0) }

  const guide: PageGuide = loginPhase ? LOGIN_GUIDES[loginPhase] : guideForPath(pathname)
  const isProductPage = /^\/products?\//u.test(pathname)
  const dockProperty = isProductPage ? '--product-dock-height' : '--mobile-nav-height'
  // A tall purchase dock must leave usable space for help in landscape.
  const dockHeight = isProductPage
    ? `min(var(--product-dock-height, 14rem), max(0px, calc(100dvh - ${MIN_PANEL_HEIGHT}px - 2rem)))`
    : 'var(--mobile-nav-height, 0px)'
  const helperBottom = `calc(${dockHeight} + max(8px, env(safe-area-inset-bottom)))`
  const guideKey = loginPhase ? guide.id : pathname
  const [cursor, setCursor] = useState<{ id: string; index: number }>({ id: guideKey, index: 0 })
  // A "?" hint asked for a specific element: jump to that item (derived during render, no effect needed).
  if (open && helpRequest && helpRequest.nonce !== handledRequest) {
    setHandledRequest(helpRequest.nonce)
    setShowTasks(false)
    const wanted = guide.items.findIndex(entry => entry.target?.includes(`"${helpRequest.target}"`))
    setCursor({ id: guideKey, index: Math.max(wanted, 0) })
  } else if (cursor.id !== guideKey) {
    setCursor({ id: guideKey, index: 0 })
    setShowTasks(false)
  }
  const index = cursor.id === guideKey ? Math.min(cursor.index, Math.max(guide.items.length - 1, 0)) : 0
  const item: GuideItem | undefined = guide.items[index]
  const selector = enabled && open && !suspended && !tourActive && !showTasks ? item?.target : undefined
  const { box } = useTargetBox(selector, `${guideKey}:${index}:${open}`, panel)

  useEffect(() => {
    const resumed = wasSuspended.current && !suspended
    wasSuspended.current = suspended
    if (suspended || !enabled || tourActive) return
    // Keep focus on the restored modal opener when it is still available.
    if (resumed && document.activeElement && document.activeElement !== document.body) return
    if (open) closeButton.current?.focus({ preventScroll: true })
    else if (restoreFocus.current) {
      restoreFocus.current = false
      launcher.current?.focus({ preventScroll: true })
    }
  }, [open, compact, enabled, suspended, tourActive])
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
  }, [guideKey, index, showTasks, compact, handledRequest])

  const close = () => {
    restoreFocus.current = true
    setShowTasks(false)
    setHelperCompact(false)
    setHelperOpen(false)
  }
  const onEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    close()
  }
  if (suspended || tourActive || !enabled) return null
  if (!open) {
    return <button ref={launcher} type="button" onClick={() => setHelperOpen(true)} aria-label="راهنمای این صفحه" aria-expanded={false}
      className={`page-helper-fab ${isProductPage ? 'page-helper-fab-product' : ''}`}>
      <CircleHelp size={20} aria-hidden="true" /><span>راهنمای این صفحه</span>
    </button>
  }

  const stageIndex = guide.stage ? STAGES.findIndex(stage => stage.id === guide.stage) : -1
  const last = index >= guide.items.length - 1
  const next = guide.next
  const notShown = Boolean(selector) && !box
  const viewportHeight = window.innerHeight
  const rootStyle = box && window.innerWidth < 1024 ? document.documentElement.style : null
  const dockPixels = rootStyle ? Number.parseFloat(rootStyle.getPropertyValue(dockProperty)) : 0
  const mobileDock = Number.isFinite(dockPixels) ? Math.max(0, dockPixels)
    : isProductPage ? 14 * (Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16) : 0
  const topHasRoom = box !== null && box.top >= MIN_PANEL_HEIGHT + SAFE_MARGIN + SPOTLIGHT_GAP
  const bottomHasRoom = box !== null && viewportHeight - box.top - box.height >= MIN_PANEL_HEIGHT + SAFE_MARGIN + SPOTLIGHT_GAP + mobileDock
  // Oversized targets are still present, but their spotlight must not shrink
  // the guide to zero. Keep regular instructions and fall back to the normal dock.
  const spotlight = topHasRoom || bottomHasRoom ? box : null
  const dockAbove = spotlight !== null && topHasRoom
    && (!bottomHasRoom || spotlight.top + spotlight.height / 2 > viewportHeight / 2)
  const topOffset = 'max(16px, env(safe-area-inset-top))'
  const maxPanelHeight = `min(70dvh, calc(100dvh - ${dockHeight} - 2rem))`
  const availablePanelHeight = spotlight && (dockAbove
    ? `calc(${spotlight.top - SPOTLIGHT_GAP}px - ${topOffset})`
    : `calc(100dvh - ${Math.max(0, spotlight.top + spotlight.height + SPOTLIGHT_GAP)}px - ${helperBottom})`)
  const dockStyle = dockAbove ? { top: topOffset } : { bottom: helperBottom }
  const go = (to: number) => setCursor({ id: guideKey, index: to })

  if (compact) {
    return <>
      {spotlight && <div aria-hidden="true" data-testid="helper-spotlight" style={{ position: 'fixed', top: spotlight.top, left: spotlight.left, width: spotlight.width, height: spotlight.height, pointerEvents: 'none', zIndex: 85, borderRadius: 14, boxShadow: '0 0 0 9999px rgba(15,23,42,0.35), 0 0 0 3px var(--color-brand-500, #168aff)' }} />}
      <section ref={panel} dir="rtl" onKeyDown={onEscape} role="region" aria-label="راهنمای این صفحه" aria-live="polite" data-testid="helper-compact"
        style={{ zIndex: 90, ...dockStyle }}
        className={`fixed inset-x-0 mx-auto flex w-[min(94vw,440px)] items-center gap-2 rounded-full border border-slate-200 bg-white py-1 ps-4 pe-1 text-slate-900 shadow-xl ${dockAbove ? '' : 'lg:!bottom-4'}`}>
        <p className="min-w-0 flex-1 truncate text-xs font-bold">{item ? `${item.title}${notShown ? ' — اکنون دیده نمی‌شود' : ''}` : guide.title}</p>
        {item && guide.items.length > 1 && <button type="button" onClick={() => go(last ? 0 : index + 1)} className="min-h-11 rounded-full bg-brand-700 px-4 text-xs font-black text-white">{last ? 'از اول' : 'بعدی'}</button>}
        <button type="button" onClick={() => setHelperCompact(false)} aria-label="بزرگ کردن راهنما" className="flex h-11 w-11 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100"><Maximize2 size={16} aria-hidden="true" /></button>
        <button type="button" ref={closeButton} onClick={close} aria-label="بستن راهنما" className="flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><X size={16} aria-hidden="true" /></button>
      </section>
    </>
  }

  return <>
    {spotlight && <div aria-hidden="true" data-testid="helper-spotlight" style={{ position: 'fixed', top: spotlight.top, left: spotlight.left, width: spotlight.width, height: spotlight.height, pointerEvents: 'none', zIndex: 85, borderRadius: 14, boxShadow: '0 0 0 9999px rgba(15,23,42,0.6), 0 0 0 3px var(--color-brand-500, #168aff)' }} />}
    <section ref={panel} dir="rtl" onKeyDown={onEscape} role="region" aria-label="راهنمای این صفحه" aria-live="polite"
      style={{ zIndex: 90, maxHeight: availablePanelHeight ? `min(${maxPanelHeight}, max(${MIN_PANEL_HEIGHT}px, ${availablePanelHeight}))` : maxPanelHeight, overflowY: 'auto', ...dockStyle }}
      className={`fixed inset-x-0 mx-auto w-[min(94vw,440px)] rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl ${spotlight ? '' : 'lg:!max-h-[70vh]'} ${dockAbove ? '' : 'lg:!bottom-4'}`}>
      <div className="flex items-start justify-between gap-3">
        <ol aria-label="مراحل خرید" className="flex min-w-0 flex-1 flex-wrap gap-1 text-[10px] font-bold">
          {STAGES.map((stage, i) => <li key={stage.id} aria-current={i === stageIndex ? 'step' : undefined}
            className={`rounded-full px-2 py-1 ${i === stageIndex ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`}>{stage.label}</li>)}
        </ol>
        <button type="button" onClick={() => { setShowTasks(false); setHelperCompact(true) }} aria-label="کوچک کردن راهنما" className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><Minimize2 size={17} aria-hidden="true" /></button>
        <button type="button" ref={closeButton} onClick={close} aria-label="بستن راهنما" className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><X size={18} aria-hidden="true" /></button>
      </div>
      <h2 className="mt-3 text-base font-black">{guide.title}</h2>
      <p className="mt-1 text-sm leading-7 text-slate-700">{resolve(guide.summary, ctx)}</p>
      <button type="button" aria-expanded={showTasks} aria-controls="page-help-tasks" onClick={() => setShowTasks(!showTasks)} className="mt-2 min-h-11 rounded-xl px-2 text-sm font-bold text-brand-800 underline">
        {showTasks ? 'بازگشت به راهنمای این صفحه' : 'راهنمای کارهای دیگر'}
      </button>
      {showTasks && <ul id="page-help-tasks" className="grid gap-1">
        {HELP_TASKS.map(task => <li key={task.to}><Link onClick={() => setShowTasks(false)} to={task.to} className="inline-flex min-h-11 items-center rounded-xl px-2 text-sm text-brand-800 underline">{task.label}</Link></li>)}
      </ul>}
      {!showTasks && item && <div className="mt-3 rounded-2xl border border-brand-200 bg-brand-50 p-3">
        <p className="text-xs font-bold text-brand-900">{(index + 1).toLocaleString('fa-IR')} از {guide.items.length.toLocaleString('fa-IR')} · {item.title}</p>
        <p className={`mt-1 text-sm leading-7 ${notShown ? 'rounded-xl bg-amber-100 p-2 text-amber-950' : 'text-brand-950'}`}>{notShown ? resolve(item.missing ?? 'این بخش اکنون روی صفحه دیده نمی‌شود.', ctx) : resolve(item.text, ctx)}</p>
      </div>}
      {!showTasks && <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {guide.items.length > 0 && <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className="min-h-11 rounded-full border border-slate-300 px-5 text-sm font-bold disabled:opacity-40">قبلی</button>}
        {guide.items.length > 0 && !last && <button type="button" onClick={() => go(index + 1)} className="min-h-11 rounded-full bg-brand-700 px-6 text-sm font-black text-white hover:bg-brand-800">بعدی</button>}
        {(last || guide.items.length === 0) && next && <button type="button" onClick={() => navigate(next.to)} className="min-h-11 rounded-full bg-brand-700 px-5 text-sm font-black text-white hover:bg-brand-800">مرحلهٔ بعد: {next.label}</button>}
        {(last || guide.items.length === 0) && !next && <button type="button" onClick={close} className="min-h-11 rounded-full bg-brand-700 px-6 text-sm font-black text-white hover:bg-brand-800">متوجه شدم</button>}
      </div>}
      <p className="mt-3 text-xs leading-6 text-slate-500">با رفتن به صفحهٔ بعد، راهنما همان صفحه را توضیح می‌دهد. راهنما به‌جای شما کلیک یا ثبت نمی‌کند. <Link to={ROUTES.help} onClick={close} className="font-bold underline">مرکز راهنما</Link></p>
    </section>
  </>
}
