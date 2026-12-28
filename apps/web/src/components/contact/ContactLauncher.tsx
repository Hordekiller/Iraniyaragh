'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Instagram, MessageCircle, Phone, Send, X } from 'lucide-react'
import type { ContactChannel, StorefrontContactLink, StorefrontContactsPublic } from '@iranyaragh/contracts'
import { jsonRequest } from '../../lib/auth/request'
import { getHelperOpen, getServerHelperOpen, subscribeHelper } from '../../lib/help-tour-state'
import { useHelperEnabled } from '../../lib/use-helper-enabled'
import { SupportHub, type ChatAvailability } from './SupportHub'

const icons = { instagram: Instagram, whatsapp: MessageCircle, bale: Send, phone: Phone, other: MessageCircle } as const
const colors: Record<ContactChannel, string> = {
  instagram: 'contact-link-instagram', whatsapp: 'contact-link-whatsapp', bale: 'contact-link-bale', phone: 'contact-link-phone', other: 'contact-link-other',
}

const refreshIntervalMs = 60_000
const requestTimeoutMs = 4_000

function contactHref(link: StorefrontContactLink) {
  if (link.channel === 'phone') return /^\+?[0-9]{7,15}$/.test(link.value) ? `tel:${link.value}` : null
  try { const url = new URL(link.value); return url.protocol === 'https:' ? url.href : null } catch { return null }
}

export function ContactLauncher({ supportPreview = false, allowLiveSupport = false, supportPanel }: {
  supportPreview?: boolean; allowLiveSupport?: boolean; supportPanel?: ReactNode
} = {}) {
  const [links, setLinks] = useState<StorefrontContactLink[]>([])
  const [availability, setAvailability] = useState<ChatAvailability>('loading')
  const showSupport = supportPreview || allowLiveSupport
  const chatStatus = supportPreview ? 'available' : availability
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const helperOpen = useSyncExternalStore(subscribeHelper, getHelperOpen, getServerHelperOpen)
  const helperEnabled = useHelperEnabled()

  useEffect(() => {
    let alive = true
    let pending = false
    let disconnected = false
    let availableUntil = 0
    const isOffline = () => navigator.onLine === false
    const refresh = async () => {
      if (!alive || document.visibilityState === 'hidden') return
      if (availableUntil && Date.now() >= availableUntil) {
        availableUntil = 0
        setAvailability('loading')
      }
      if (pending) return
      if (isOffline()) {
        setAvailability('offline')
        return
      }
      pending = true
      disconnected = false
      try {
        const { data } = await jsonRequest<StorefrontContactsPublic>('/api/v1/catalog/storefront-contacts', {
          credentials: 'omit', timeoutMs: requestTimeoutMs,
        })
        if (!alive || disconnected) return
        availableUntil = 0
        if (Array.isArray(data?.links)) setLinks(data.links)
        if (!Array.isArray(data?.links) ||
          (data.supportChatAvailable !== undefined && data.supportChatAvailable !== true)) {
          setAvailability('error')
        } else if (data.supportChatAvailable === true) {
          availableUntil = Date.now() + refreshIntervalMs + requestTimeoutMs
          setAvailability('available')
        } else {
          setAvailability('unavailable')
        }
      } catch {
        if (alive && !disconnected) {
          availableUntil = 0
          setAvailability(isOffline() ? 'offline' : 'error')
        }
      } finally {
        pending = false
        // An earlier response cannot restore chat after the browser went offline.
        if (disconnected && !isOffline()) void refresh()
      }
    }
    const triggerRefresh = () => { void refresh() }
    const onOnline = () => {
      setAvailability(current => current === 'offline' ? 'loading' : current)
      triggerRefresh()
    }
    const onOffline = () => {
      disconnected = true
      availableUntil = 0
      setAvailability('offline')
    }
    triggerRefresh()
    const timer = window.setInterval(triggerRefresh, refreshIntervalMs)
    document.addEventListener('visibilitychange', triggerRefresh)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', triggerRefresh)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (event.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
        requestAnimationFrame(() => { if (button.current?.getAttribute('aria-expanded') === 'false') button.current.focus() })
        return
      }
      if (!showSupport || event.key !== 'Tab' || !window.matchMedia('(max-width: 639px)').matches) return
      const panel = root.current?.querySelector('.support-hub')
      if (!panel) return
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])')).filter(el => el.getClientRects().length > 0)
      const first = focusable[0]; const last = focusable.at(-1)
      if (!first || !last) return
      const target = document.activeElement
      if (!panel.contains(target) || (event.shiftKey ? target === first : target === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, showSupport])

  const published = links.filter(link => contactHref(link) !== null)
  if ((!published.length && !showSupport) || (helperEnabled && helperOpen)) return null

  const close = () => { setOpen(false); requestAnimationFrame(() => button.current?.focus()) }
  const channels = published.map(link => {
    const Icon = icons[link.channel]
    const href = contactHref(link)!
    return <a key={link.id} href={href} target={link.channel === 'phone' ? undefined : '_blank'} rel={link.channel === 'phone' ? undefined : 'noopener noreferrer'} tabIndex={open ? 0 : -1} className={`contact-popover-link ${colors[link.channel]}`}>
      <span className="contact-popover-icon"><Icon size={19} aria-hidden="true" /></span><span>{link.label}</span>
    </a>
  })

  return <div ref={root} className={`contact-launcher ${showSupport ? 'support-preview-launcher' : ''} ${/^\/products?\//u.test(pathname) ? 'contact-launcher-product' : ''}`}>
    {showSupport ? (open && <SupportHub close={close} chatStatus={chatStatus} panel={supportPanel} channels={channels.length ? <div className="support-hub-channels"><h3>راه‌های دیگر ارتباط</h3>{channels}</div> : null} />) :
      <nav id="contact-launcher-menu" aria-label="راه‌های ارتباط با فروشگاه" aria-hidden={!open} className={`contact-popover ${open ? 'contact-popover-open' : ''}`}>
        <div className="contact-popover-heading"><span>ارتباط با ایرانی یراق</span><button type="button" aria-label="بستن راه‌های ارتباط" tabIndex={open ? 0 : -1} onClick={close}><X size={18} aria-hidden="true" /></button></div>
        <div className="contact-popover-list">{channels}</div>
      </nav>}
    <button ref={button} type="button" className="contact-launcher-button" aria-label="راه‌های ارتباط با فروشگاه" aria-controls={open || !showSupport ? "contact-launcher-menu" : undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
      {showSupport ? <img src="/support-chat.webp" width={38} height={38} alt="" /> : <MessageCircle size={21} aria-hidden="true" />}<span>{showSupport ? 'پشتیبانی' : 'ارتباط با ما'}</span>
    </button>
  </div>
}
