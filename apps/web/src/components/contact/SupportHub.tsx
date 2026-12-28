import { ArrowLeft, BookOpen, ChevronLeft, Headphones, House, MessageCircle, PackageSearch, Phone, RotateCcw, Search, X } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'

export type ChatAvailability = 'loading' | 'offline' | 'error' | 'unavailable' | 'available'
const chatStatusText = {
  loading: 'در حال بررسی دسترسی به گفت‌وگو…',
  offline: 'اتصال اینترنت برقرار نیست.',
  error: 'بررسی دسترسی به گفت‌وگو ممکن نشد.',
  unavailable: 'گفت‌وگو در حال حاضر در دسترس نیست.',
} as const

type Section = 'home' | 'messages' | 'guides'
const sections = [
  { id: 'home', title: 'خانه', icon: House },
  { id: 'messages', title: 'پیام‌رسان', icon: MessageCircle },
  { id: 'guides', title: 'راهنما', icon: BookOpen },
] as const
const guides = [
  { title: 'پیگیری سفارش', summary: 'وضعیت پرداخت و ارسال سفارش‌تان را بررسی کنید.', href: '/orders', icon: PackageSearch },
  { title: 'مرجوعی و خدمات پس از خرید', summary: 'شرایط و مسیر پیگیری مشکل سفارش را ببینید.', href: '/help/returns-support', icon: RotateCcw },
  { title: 'تماس با فروشگاه', summary: 'راه‌های ارتباطی فروشگاه را پیدا کنید.', href: '/contact', icon: Phone },
] as const

const normalize = (value: string) => value.normalize('NFKC').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s]+/g, ' ').trim().toLowerCase()

export function SupportHub({ close, chatStatus, panel, channels }: { close: () => void; chatStatus: ChatAvailability; panel: ReactNode; channels: ReactNode }) {
  const [section, setSection] = useState<Section>('home')
  const [hasOpenedMessages, setHasOpenedMessages] = useState(false)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const title = useId()
  const main = useRef<HTMLDivElement>(null)
  const statusText = chatStatus === 'available' ? null : chatStatusText[chatStatus]
  const matched = guides.filter(guide => normalize(guide.title + ' ' + guide.summary).includes(normalize(query)))
  function select(next: Section, focusSearch = false) {
    if (next === 'messages') setHasOpenedMessages(true)
    setSection(next)
    if (main.current) main.current.scrollTop = 0
    if (focusSearch) requestAnimationFrame(() => search.current?.focus())
  }
  return <section id="contact-launcher-menu" aria-labelledby={title} className="support-hub" dir="rtl">
    <header className="support-hub-header">
      <img src="/support-chat.webp" alt="" width={40} height={40} />
      <div><h2 id={title}>پشتیبانی ایرانی یراق</h2><p>{section === 'messages' ? 'گفت‌وگو با تیم فروشگاه' : section === 'guides' ? 'مرکز راهنمای مشتری' : 'راهنما و گفت‌وگو'}</p></div>
      <button type="button" className="support-hub-close" aria-label="بستن پشتیبانی" onClick={close}><X size={21} aria-hidden="true" /></button>
    </header>
    <div ref={main} className="support-hub-main">
      {section === 'home' && <>
        <div className="support-hub-hero">
          <span className="support-hub-kicker"><span aria-hidden="true" /> مرکز ارتباط با فروشگاه</span>
          <h3>چطور کمکتون کنیم؟</h3>
          <p>برای انتخاب یراق یا پیگیری خرید، از همین‌جا شروع کنید.</p>
          {statusText ? <p role="status">{statusText} <a className="support-hub-help-link" href="/contact">تماس با فروشگاه</a></p> :
            <button type="button" className="support-hub-cta" onClick={() => select('messages')}>شروع گفت‌وگو <ArrowLeft size={18} aria-hidden="true" /></button>}
        </div>
        <div className="support-hub-home">
          <h3>دسترسی سریع</h3>
          <a className="support-hub-card" href="/orders"><span className="support-hub-icon"><PackageSearch size={20} aria-hidden="true" /></span><span><strong>پیگیری سفارش</strong><small>وضعیت خرید و ارسال</small></span><ChevronLeft size={18} aria-hidden="true" /></a>
          <button className="support-hub-card" type="button" onClick={() => select('guides', true)}><span className="support-hub-icon"><Search size={20} aria-hidden="true" /></span><span><strong>جست‌وجو در راهنما</strong><small>سفارش، مرجوعی و تماس</small></span><ChevronLeft size={18} aria-hidden="true" /></button>
          {channels}
        </div>
      </>}
      {hasOpenedMessages && <div className="support-hub-conversation" hidden={section !== 'messages'}>
        {statusText ? <p role="status">{statusText}</p> : <>
          <div className="support-hub-team"><span className="support-hub-icon"><Headphones size={20} aria-hidden="true" /></span><div><h3>تیم پشتیبانی فروشگاه</h3><p>پیام و پاسخ همین‌جا نمایش داده می‌شن.</p></div></div>
          {panel}
        </>}
        <a className="support-hub-card" href="/contact"><span className="support-hub-icon"><Phone size={20} aria-hidden="true" /></span><span><strong>تماس با فروشگاه</strong><small>اگر گفت‌وگو در دسترس نیست، از راه‌های ارتباطی فروشگاه استفاده کنید.</small></span><ChevronLeft size={18} aria-hidden="true" /></a>
      </div>}
      {section === 'guides' && <div className="support-hub-guides">
        <label className="support-hub-search"><Search size={20} aria-hidden="true" /><input ref={search} value={query} type="search" aria-label="جست‌وجو در راهنما" placeholder="مثلاً مرجوعی یا سفارش…" onChange={event => setQuery(event.target.value)} /></label>
        <h3>موضوع‌های راهنما</h3>
        {matched.map(guide => <a className="support-hub-card" key={guide.href} href={guide.href}><span className="support-hub-icon"><guide.icon size={20} aria-hidden="true" /></span><span><strong>{guide.title}</strong><small>{guide.summary}</small></span><ChevronLeft size={18} aria-hidden="true" /></a>)}
        {!matched.length && <p role="status" className="support-hub-empty">نتیجه‌ای پیدا نشد. عبارت دیگه‌ای جست‌وجو کنید.</p>}
        <a className="support-hub-help-link" href="/help">مرکز راهنمای مشتری <ChevronLeft size={16} aria-hidden="true" /></a>
      </div>}
    </div>
    <nav className="support-hub-nav" aria-label="بخش‌های پشتیبانی">{sections.map(item => <button key={item.id} type="button" aria-current={section === item.id ? 'page' : undefined} onClick={() => select(item.id)}>
      <item.icon size={21} aria-hidden="true" /><span>{item.title}</span>
    </button>)}</nav>
  </section>
}
