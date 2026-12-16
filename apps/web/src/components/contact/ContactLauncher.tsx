'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { Instagram, MessageCircle, Phone, Send, X } from 'lucide-react'
import type { ContactChannel, StorefrontContactLink, StorefrontContactsPublic } from '@iranyaragh/contracts'
import { jsonRequest } from '../../lib/auth/request'
import { getHelperOpen, getServerHelperOpen, subscribeHelper } from '../../lib/help-tour-state'
import { useHelperEnabled } from '../../lib/use-helper-enabled'
import { SupportHub } from './SupportHub'

const icons = { instagram: Instagram, whatsapp: MessageCircle, bale: Send, phone: Phone, other: MessageCircle } as const
const colors: Record<ContactChannel, string> = {
  instagram: 'contact-link-instagram', whatsapp: 'contact-link-whatsapp', bale: 'contact-link-bale', phone: 'contact-link-phone', other: 'contact-link-other',
}

function contactHref(link: StorefrontContactLink) {
  if (link.channel === 'phone') return /^\+?[0-9]{7,15}$/.test(link.value) ? `tel:${link.value}` : null
  try { const url = new URL(link.value); return url.protocol === 'https:' ? url.href : null } catch { return null }
}

export function ContactLauncher({ supportPreview = false, allowLiveSupport = false, supportPanel }: {
  supportPreview?: boolean; allowLiveSupport?: boolean; supportPanel?: ReactNode
} = {}) {
  const [links, setLinks] = useState<StorefrontContactLink[]>([])
  const [liveSupport, setLiveSupport] = useState(false)
  const showSupport = supportPreview || (allowLiveSupport && liveSupport)
  const [openedAt, setOpenedAt] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const open = openedAt === pathname
  const helperOpen = useSyncExternalStore(subscribeHelper, getHelperOpen, getServerHelperOpen)
  const helperEnabled = useHelperEnabled()

  useEffect(() => {
    let alive = true
    let pending = false
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const response = await jsonRequest<StorefrontContactsPublic>('/api/v1/catalog/storefront-contacts', {
          credentials: 'omit', timeoutMs: 4000,
        })
        if (!alive) return
        if (Array.isArray(response.data.links)) setLinks(response.data.links)
        setLiveSupport(Array.isArray(response.data.links) && response.data.supportChatAvailable === true)
      } catch {
        if (alive) setLiveSupport(false) // Keep previously loaded ordinary contact links.
      } finally { pending = false }
    }
    const triggerRefresh = () => { void refresh() }
    triggerRefresh()
    const timer = window.setInterval(triggerRefresh, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') triggerRefresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpenedAt(null) }
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (event.key === 'Escape') {
        setOpenedAt(null)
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

  const close = () => { setOpenedAt(null); requestAnimationFrame(() => button.current?.focus()) }
  const channels = published.map(link => {
    const Icon = icons[link.channel]
    const href = contactHref(link)!
    return <a key={link.id} href={href} target={link.channel === 'phone' ? undefined : '_blank'} rel={link.channel === 'phone' ? undefined : 'noopener noreferrer'} tabIndex={open ? 0 : -1} className={`contact-popover-link ${colors[link.channel]}`}>
      <span className="contact-popover-icon"><Icon size={19} aria-hidden="true" /></span><span>{link.label}</span>
    </a>
  })

  return <div ref={root} className={`contact-launcher ${showSupport ? 'support-preview-launcher' : ''} ${/^\/products?\//u.test(pathname) ? 'contact-launcher-product' : ''}`}>
    {showSupport ? (open && <SupportHub close={close} panel={supportPanel} channels={channels.length ? <div className="support-hub-channels"><h3>راه‌های دیگر ارتباط</h3>{channels}</div> : null} />) :
      <nav id="contact-launcher-menu" aria-label="راه‌های ارتباط با فروشگاه" aria-hidden={!open} className={`contact-popover ${open ? 'contact-popover-open' : ''}`}>
        <div className="contact-popover-heading"><span>ارتباط با ایرانی یراق</span><button type="button" aria-label="بستن راه‌های ارتباط" tabIndex={open ? 0 : -1} onClick={close}><X size={18} aria-hidden="true" /></button></div>
        <div className="contact-popover-list">{channels}</div>
      </nav>}
    <button ref={button} type="button" className="contact-launcher-button" aria-label="راه‌های ارتباط با فروشگاه" aria-controls="contact-launcher-menu" aria-expanded={open} onClick={() => setOpenedAt(open ? null : pathname)}>
      {showSupport ? <img src="/support-chat.webp" width={38} height={38} alt="" /> : <MessageCircle size={21} aria-hidden="true" />}<span>{showSupport ? 'پشتیبانی' : 'ارتباط با ما'}</span>
    </button>
  </div>
}
