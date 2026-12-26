'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react'

import type { HighlightPublicGroup } from '@iranyaragh/contracts'
import { useCatalogApi } from '../../state/catalog-context'
export type HomeHighlight = HighlightPublicGroup

const IMAGE_DURATION_MS = 6000

function internalHref(href?: string) {
  if (!href?.startsWith('/') || href.startsWith('//') || href.includes('\\')) return undefined
  if (Array.from(href).some(ch => ch.charCodeAt(0) <= 32 || ch.charCodeAt(0) === 127)) return undefined
  return /^\/(?:products|categories|blog)\/[a-zA-Z0-9_-]{1,180}$/u.test(href) ? href : undefined
}

export function HomeHighlights({ highlights }: { highlights: HomeHighlight[] }) {
  const groups = useMemo(() => highlights.filter(group => group.slides.length > 0), [highlights])
  const [active, setActive] = useState<{ groupId: string; slideId: string } | null>(null)
  const [paused, setPaused] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const activeProgress = useRef<HTMLSpanElement>(null)
  const imageElement = useRef<HTMLImageElement | null>(null)
  const [readyImage, setReadyImage] = useState<HTMLImageElement | null>(null)
  const bindImage = useCallback((node: HTMLImageElement | null) => {
    imageElement.current = node
    if (node?.complete && node.naturalWidth > 0) setReadyImage(node)
  }, [])
  const imageClock = useRef<{ groupId: string; slideId: string; url: string; elapsed: number } | null>(null)
  const groupIndex = groups.findIndex(g => g.id === active?.groupId)
  const group = groups[groupIndex]
  const index = group?.slides.findIndex(s => s.id === active?.slideId) ?? -1
  const slide = group?.slides[index]
  const open = Boolean(slide)

  function close() {
    setActive(null)
    setPaused(false)
    setFailed(false)
  }

  function move(offset: -1 | 1) {
    if (!group || index < 0) return
    const adjacent = group.slides[index + offset]
    const nextGroup = groups[groupIndex + offset]
    if (adjacent) setActive({ groupId: group.id, slideId: adjacent.id })
    else if (nextGroup) setActive({ groupId: nextGroup.id, slideId: (offset === 1 ? nextGroup.slides[0] : nextGroup.slides.at(-1))!.id })
    else if (offset === 1) close()
    setFailed(false)
  }

  useEffect(() => {
    const element = dialog.current
    if (open && element && !element.open) element.showModal()
    if (!open && element?.open) {
      element.close()
      opener.current?.focus()
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])

  useEffect(() => {
    if (!slide || slide.kind !== 'IMAGE' || !group) {
      imageClock.current = null
      return
    }
    if (imageClock.current?.groupId !== group.id || imageClock.current.slideId !== slide.id || imageClock.current.url !== slide.url) {
      imageClock.current = { groupId: group.id, slideId: slide.id, url: slide.url, elapsed: 0 }
    }
    const clock = imageClock.current
    // Capture the current element so cleanup cannot move the next slide's progress bar.
    const progress = activeProgress.current
    const draw = (elapsed: number) => {
      if (progress) progress.style.transform = `scaleX(${Math.min(1, elapsed / IMAGE_DURATION_MS)})`
    }
    draw(clock.elapsed)
    if (paused || failed || !readyImage || readyImage !== imageElement.current) return
    const advance = () => {
      const next = group.slides[index + 1]
      const nextGroup = groups[groupIndex + 1]
      if (next) setActive({ groupId: group.id, slideId: next.id })
      else if (nextGroup) setActive({ groupId: nextGroup.id, slideId: nextGroup.slides[0].id })
      else setActive(null)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let tick: ReturnType<typeof setInterval> | undefined
    let startedAt: number | null = null
    const elapsedNow = () => Math.min(IMAGE_DURATION_MS, clock.elapsed + (startedAt === null ? 0 : Math.max(0, performance.now() - startedAt)))
    const stop = () => {
      clearTimeout(timer)
      clearInterval(tick)
      clock.elapsed = elapsedNow()
      startedAt = null
      draw(clock.elapsed)
    }
    const start = () => {
      if (document.hidden || startedAt !== null) return
      startedAt = performance.now()
      tick = setInterval(() => draw(elapsedNow()), 100)
      timer = setTimeout(() => {
        stop()
        advance()
      }, Math.max(0, IMAGE_DURATION_MS - clock.elapsed))
    }
    const visibility = () => { if (document.hidden) stop(); else start() }
    document.addEventListener('visibilitychange', visibility)
    start()
    return () => { stop(); document.removeEventListener('visibilitychange', visibility) }
  }, [slide, paused, failed, group, index, groupIndex, groups, readyImage])

  useEffect(() => {
    if (paused) video.current?.pause()
    const visibility = () => { if (document.hidden) video.current?.pause() }
    document.addEventListener('visibilitychange', visibility)
    return () => document.removeEventListener('visibilitychange', visibility)
  }, [paused])

  if (!groups.length) return null
  const href = internalHref(slide?.href)
  const links = [...new Map(groups.flatMap(item => item.slides.flatMap(entry => {
    const path = internalHref(entry.href)
    return path && entry.ctaLabel?.trim() ? [[path, { path, label: entry.ctaLabel, title: item.title }] as const] : []
  }))).values()]
  const editorialLinks=groups.filter(item=>item.webStory&&/^[A-Za-z0-9_-]{1,64}$/u.test(item.id))
  return (
    <section dir="rtl" className="mx-auto mt-5 max-w-[1280px] px-4 lg:px-6" aria-label="استوری و هایلایت">
      <h2 className="mb-3 text-lg font-black text-slate-900">هایلایت‌های ایرانی یراق</h2>
      <ul className="flex gap-4 overflow-x-auto pb-3">
        {groups.map(item => (
          <li key={item.id} className="w-[88px] shrink-0 text-center">
            <button type="button" className="w-full rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0054B8]" onClick={event => { opener.current = event.currentTarget; setActive({groupId: item.id, slideId: item.slides[0].id}); setPaused(false); setFailed(false) }}>
              <span className="mx-auto block size-[76px] rounded-full bg-gradient-to-br from-[#0054B8] to-[#C4CAD3] p-[3px]">
                <img src={item.coverUrl} alt="" loading="lazy" decoding="async" width={70} height={70} className="size-full rounded-full border-2 border-white object-cover" />
              </span>
              <span className="mt-2 block text-xs font-bold leading-5 text-slate-800">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {(links.length > 0 || editorialLinks.length > 0) && <ul aria-label="پیوندهای مرتبط با هایلایت‌ها" className="mb-2 flex gap-2 overflow-x-auto pb-2">
        {editorialLinks.map(item=><li key={'story:'+item.id} className="shrink-0"><a href={'/stories/'+item.id} className="block rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0054B8] underline">{'داستان آموزشی: '+item.title}</a></li>)}
        {links.map(link => <li key={link.path} className="shrink-0"><a href={link.path} className="block rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#0054B8] underline">{`${link.title}: ${link.label}`}</a></li>)}
      </ul>}
      <dialog ref={dialog} dir="rtl" aria-label={group?.title ?? 'هایلایت'} className="fixed inset-0 m-auto h-[100dvh] max-h-none w-screen max-w-none overflow-hidden bg-[#101827] text-white backdrop:bg-black/70 sm:h-[min(87dvh,760px)] sm:w-[min(100vw,430px)] sm:rounded-3xl" onCancel={event => { event.preventDefault(); close() }} onKeyDown={event => {
        if (event.target instanceof HTMLVideoElement) return
        if (event.key === 'ArrowLeft') { event.preventDefault(); move(1) }
        if (event.key === 'ArrowRight') { event.preventDefault(); move(-1) }
      }}>
        {slide && group && (
          <div className="flex h-full flex-col">
            <div className="flex gap-1 px-4 pt-4" aria-label={`اسلاید ${index + 1} از ${group.slides.length}`}>
              {group.slides.map((s, i) => (
                <span key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30" aria-hidden="true">
                  <span ref={i === index ? activeProgress : undefined} key={`${group.id}:${s.id}:${i === index}`} className="block h-full origin-right rounded-full bg-white transition-transform duration-100 ease-linear motion-reduce:transition-none" style={{transform: `scaleX(${i < index ? 1 : 0})`}} />
                </span>
              ))}
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="font-bold">{group.title}</span>
              <div className="flex gap-2">
                {slide.kind === 'IMAGE' && <button type="button" aria-label={paused ? 'ادامه نمایش' : 'توقف نمایش'} onClick={() => setPaused(p => !p)} className="rounded-full bg-white/10 p-3">{paused ? <Play size={20} /> : <Pause size={20} />}</button>}
                <button type="button" aria-label="بستن هایلایت" onClick={close} className="rounded-full bg-white/10 p-3"><X size={22} /></button>
              </div>
            </div>
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black">
              {failed ? <p role="alert" className="px-4 text-center">رسانه در دسترس نیست. می‌توانید به اسلاید بعدی بروید.</p> : slide.kind === 'IMAGE' ? <img key={group.id + ":" + slide.id + ":" + slide.url} ref={bindImage} src={slide.url} alt={slide.alt} className="max-h-full w-full object-contain" onLoad={event => { if (event.currentTarget === imageElement.current) setReadyImage(event.currentTarget) }} onError={event => { if(event.currentTarget === imageElement.current) setFailed(true) }} /> : (
                <video key={slide.id} ref={video} src={slide.url} poster={slide.posterUrl} aria-label={slide.alt} controls playsInline preload="none" className="max-h-full w-full object-contain" onTimeUpdate={event => {
                  const { currentTime, duration } = event.currentTarget
                  if (activeProgress.current && Number.isFinite(duration) && duration > 0 && Number.isFinite(currentTime)) {
                    activeProgress.current.style.transform = `scaleX(${Math.max(0, Math.min(1, currentTime / duration))})`
                  }
                }} onEnded={() => move(1)} onError={() => setFailed(true)} />
              )}
            </div>
            {slide.caption && <p className="px-4 pt-3 text-sm leading-6">{slide.caption}</p>}
            {href && slide.ctaLabel && <a href={href} className="mx-4 mt-3 block rounded-xl bg-white px-4 py-3 text-center font-bold text-[#0054B8]">{slide.ctaLabel}</a>}
            <div className="flex justify-between gap-2 p-4">
              <button type="button" disabled={groupIndex === 0 && index === 0} className="rounded-xl bg-white/10 px-4 py-3 disabled:opacity-40" onClick={() => move(-1)}><ChevronRight className="inline" size={20} /> قبلی</button>
              <button type="button" className="rounded-xl bg-white/10 px-4 py-3" onClick={() => move(1)}>بعدی <ChevronLeft className="inline" size={20} /></button>
            </div>
          </div>
        )}
      </dialog>
    </section>
  )
}

/** Server-fed initial snapshot; client-only views use the original one-request path. */
export function HomeHighlightsFeed({ initialHighlights }: { initialHighlights?: HomeHighlight[] } = {}) {
  const api = useCatalogApi()
  const [highlights, setHighlights] = useState<HomeHighlight[]>(initialHighlights ?? [])
  useEffect(() => {
    if (!api.getHomepageHighlights) return
    let controller: AbortController | undefined
    let lastRequest = initialHighlights === undefined ? -Infinity : Date.now()
    const refresh = () => {
      // One decorative request on mount and at most one per 30 seconds on return.
      if (document.hidden || Date.now() - lastRequest < 30_000) return
      lastRequest = Date.now()
      controller?.abort()
      const current = new AbortController()
      controller = current
      void api.getHomepageHighlights!(current.signal).then(items => {
        if (!current.signal.aborted) setHighlights(Array.isArray(items) ? items : [])
      }, () => { if (!current.signal.aborted) setHighlights([]) })
    }
    if (initialHighlights === undefined) refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller?.abort()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [api, initialHighlights])

  return <HomeHighlights highlights={highlights} />
}
