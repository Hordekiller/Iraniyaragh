'use client'

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { tourById, type TourStep } from '../../lib/help-tours'
import { getServerTourState, getTourState, setTourState, stopTour, subscribeTour } from '../../lib/help-tour-state'
import { useTargetBox } from '../../lib/use-target-box'
import { useHelperEnabled } from '../../lib/use-helper-enabled'
import { useAuth } from '../../state/auth-context'

/** On-page guide: highlights the real button of the current step and never acts for the customer. */
export function GuidedTour({ suspended = false }: { suspended?: boolean } = {}) {
  const tourState = useSyncExternalStore(subscribeTour, getTourState, getServerTourState)
  const auth = useAuth()
  const enabled = useHelperEnabled()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const tour = tourState ? tourById(tourState.id) : undefined
  const signedIn = auth.state.phase === 'authenticated'

  // Steps that do not apply to this customer (guest-only vs signed-in-only) are skipped.
  const applicable = useMemo(() => (tour?.steps ?? []).map((step, index) => ({ step, index }))
    .filter(({ step }) => !step.when || (step.when === 'authenticated') === signedIn), [tour, signedIn])
  const current = tourState ? applicable.find(item => item.index >= tourState.index) ?? null : null
  const position = current ? applicable.findIndex(item => item.index === current.index) : -1

  const stepIndex = current?.index ?? -1
  const step: TourStep | undefined = current?.step
  const onRightPage = !step?.onRoute || new RegExp(step.onRoute, 'u').test(pathname)
  const panel = useRef<HTMLElement>(null)
  const selector = enabled && !suspended && onRightPage ? step?.target : undefined

  const { box, element } = useTargetBox(selector, `${tour?.id}:${stepIndex}:${pathname}`, panel)

  const go = useCallback((direction: 1 | -1) => {
    if (!tour || position < 0) return
    const target = applicable[position + direction]
    if (!target) { if (direction === 1) stopTour(); return }
    setTourState({ id: tour.id, index: target.index })
  }, [applicable, position, tour])

  // Past the last applicable step (e.g. the customer signed in): finish quietly.
  useEffect(() => { if (tourState && tour && !current) stopTour() }, [tourState, tour, current])
  useEffect(() => { if (tourState && !tour) stopTour() }, [tourState, tour])

  // "Click the highlighted button" steps move on by themselves once the customer does it.
  useEffect(() => {
    if (!step?.advanceOnClick || !element) return
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Node && element.contains(event.target) && getTourState() === tourState) go(1)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [step, element, go, tourState])

  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
  }, [tour, stepIndex, pathname])

  if (suspended || !enabled || !tour || !step || !current) return null

  const total = applicable.length
  const last = position === total - 1
  const above = box ? box.top - 24 : 0
  const below = box ? window.innerHeight - box.top - box.height - 24 : 0
  const spotlight = Math.max(above, below) >= 150 ? box : null
  const dockAbove = spotlight && above > below
  const maxHeight = spotlight ? `min(65dvh, ${Math.max(above, below)}px)` : '65dvh'
  const text = !onRightPage || (selector && !box) ? (step.missing ?? step.text) : step.text
  const showMissing = !onRightPage || (Boolean(selector) && !box)

  return <>
    {spotlight && <div aria-hidden="true" data-testid="tour-spotlight" style={{ position: 'fixed', top: spotlight.top, left: spotlight.left, width: spotlight.width, height: spotlight.height, pointerEvents: 'none', zIndex: 85, borderRadius: 14, boxShadow: '0 0 0 9999px rgba(15,23,42,0.6), 0 0 0 3px #ea580c' }} />}
    <section
      ref={panel}
      onKeyDown={event => { if (event.key === 'Escape') stopTour() }}
      role="region"
      aria-label="راهنمای تعاملی"
      aria-live="polite"
      style={{ zIndex: 90, maxHeight, overflowY: 'auto', ...(dockAbove ? { top: 16 } : { bottom: 'max(16px, env(safe-area-inset-bottom))' }) }}
      className="fixed inset-x-0 mx-auto w-[min(92vw,420px)] rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-bold text-brand-800">{tour.title} · مرحلهٔ {(position + 1).toLocaleString('fa-IR')} از {total.toLocaleString('fa-IR')}</p>
        <button type="button" onClick={stopTour} aria-label="بستن راهنما" className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><X size={18} aria-hidden="true" /></button>
      </div>
      <h2 className="mt-1 text-base font-black">{step.title}</h2>
      <p className={`mt-2 text-sm leading-7 ${showMissing ? 'rounded-2xl bg-amber-50 p-3 text-amber-900' : 'text-slate-700'}`}>{text}</p>
      {!onRightPage && step.goto && step.goto.to !== pathname && <button type="button" onClick={() => navigate(step.goto!.to)} className="mt-3 inline-flex min-h-11 items-center rounded-full bg-slate-900 px-5 text-sm font-bold text-white hover:bg-brand-800">{step.goto.label}</button>}
      <div className="mt-4 flex items-center justify-between gap-2">
        <button type="button" onClick={() => go(-1)} disabled={position === 0} className="min-h-11 rounded-full border border-slate-300 px-5 text-sm font-bold disabled:opacity-40">قبلی</button>
        <button type="button" onClick={() => go(1)} className="min-h-11 rounded-full bg-brand-700 px-6 text-sm font-black text-white hover:bg-brand-800">{last ? 'پایان' : 'بعدی'}</button>
      </div>
    </section>
  </>
}
