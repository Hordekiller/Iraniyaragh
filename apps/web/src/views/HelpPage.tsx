'use client'

import { IntroText } from '../components/legal/PublishedIntro'
import { useRef, useState } from 'react'
import { searchHelp } from '../lib/help-search'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpen, ChevronDown, MousePointerClick, Search, X } from 'lucide-react'
import { SupplierContactCard } from '../components/legal/LegalDocument'
import { HELP_TOPICS, type HelpNoteKind, type HelpSection, type HelpTopic } from '../lib/help-content'
import { ROUTES } from '../lib/routes'
import { startTour } from '../lib/help-tour-state'
import { tourById } from '../lib/help-tours'
import { useHelperEnabled } from '../lib/use-helper-enabled'
import { NotFoundPage } from './NotFoundPage'

const noteStyle: Record<HelpNoteKind, { label: string; className: string }> = {
  tip: { label: 'نکته: ', className: 'border-emerald-200 bg-emerald-50 text-emerald-900' },
  warning: { label: 'توجه: ', className: 'border-red-200 bg-red-50 text-red-900' },
  pending: { label: 'پیش از خرید: ', className: 'border-amber-200 bg-amber-50 text-amber-900' },
}

function Section({ section, id }: { section: HelpSection; id: string }) {
  const note = section.note ? noteStyle[section.note.kind] : null
  return <section aria-labelledby={id} className="rounded-3xl border border-slate-200 bg-white p-5 lg:p-6">
    <h2 id={id} className="scroll-mt-44 text-base font-black text-slate-900">{section.heading}</h2>
    {section.paragraphs?.map(text => <p key={text} className="mt-3 text-sm leading-7 text-slate-700">{text}</p>)}
    {section.steps && <ol className="mt-3 grid gap-2 text-sm leading-7 text-slate-700">
      {section.steps.map((step, index) => <li key={step} className="flex gap-3">
        <span aria-hidden="true" className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-black text-brand-900">{(index + 1).toLocaleString('fa-IR')}</span>
        <span>{step}</span>
      </li>)}
    </ol>}
    {section.bullets && <ul className="mt-3 grid gap-2 text-sm leading-7 text-slate-700">
      {section.bullets.map(text => <li key={text} className="flex gap-2"><span aria-hidden="true">•</span><span>{text}</span></li>)}
    </ul>}
    {section.note && note && <p className={`mt-4 rounded-2xl border p-4 text-sm leading-7 ${note.className}`}><strong>{note.label}</strong>{section.note.text}</p>}
  </section>
}

function Faq({ topic }: { topic: HelpTopic }) {
  if (!topic.faq?.length) return null
  return <section aria-labelledby={`${topic.slug}-faq`} className="rounded-3xl border border-slate-200 bg-white p-5 lg:p-6">
    <h2 id={`${topic.slug}-faq`} className="scroll-mt-44 text-base font-black text-slate-900">پرسش‌های پرتکرار</h2>
    <div className="mt-3 divide-y divide-slate-100">
      {topic.faq.map(item => <details key={item.question} className="group py-1">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-slate-900">
          {item.question}<ChevronDown size={16} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <p className="pb-3 text-sm leading-7 text-slate-700">{item.answer}</p>
      </details>)}
    </div>
  </section>
}

const groups: { label: string; slugs: HelpTopic['slug'][] }[] = [
  { label: 'انتخاب و خرید', slugs: ['find-products', 'compare-wishlist', 'cart', 'checkout', 'custom-doors'] },
  { label: 'پرداخت و پیگیری', slugs: ['payment', 'orders', 'invoices-credit', 'returns-support'] },
  { label: 'حساب و پشتیبانی', slugs: ['login', 'account', 'notifications-reviews', 'troubleshooting'] },
  { label: 'پروژه و تخفیف', slugs: ['projects', 'trade', 'loyalty-discounts'] },
]

export function HelpPage({ editorialTopics = HELP_TOPICS }: { editorialTopics?: readonly HelpTopic[] } = {}) {
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [group, setGroup] = useState<typeof groups[number] | null>(null)
  const topics = searchHelp(query, editorialTopics).filter(topic => !group || group.slugs.includes(topic.slug))
  return <article className="mx-auto max-w-[1000px] px-4 py-6 lg:px-6 lg:py-10">
    <header className="rounded-3xl border border-brand-100 bg-brand-50 p-5 sm:p-8">
      <h1 className="flex items-center gap-3 text-xl font-black text-slate-950 lg:text-2xl">
        <BookOpen className="shrink-0 text-brand-800" aria-hidden="true" />مرکز راهنمای مشتری
      </h1>
      <p className="mt-2 text-sm leading-7 text-slate-700 [overflow-wrap:anywhere]"><IntroText fallback="از انتخاب کالا تا پیگیری سفارش، موضوع را جست‌وجو کنید یا یکی از راهنماهای پایین صفحه را باز کنید." /></p>
      <div role="search" aria-label="مرکز راهنما" className="mt-4">
        <label htmlFor="help-search" className="sr-only">جست‌وجو در راهنما</label>
        <div className="mt-2 flex items-center gap-3 rounded-2xl border border-slate-300 bg-white px-4 focus-within:ring-2 focus-within:ring-brand-700">
          <Search size={20} aria-hidden="true" className="shrink-0 text-slate-500" />
          <input id="help-search" ref={search} type="search" value={query} maxLength={120} onChange={event => { setQuery(event.target.value); setGroup(null) }}
            placeholder="جست‌وجو، مثلاً کد تخفیف یا پیگیری سفارش" aria-controls="help-results"
            className="min-h-13 min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:hidden" />
          {query && <button type="button" aria-label="پاک کردن جست‌وجو" className="grid size-11 place-items-center rounded-full hover:bg-slate-100"
            onClick={() => { setQuery(''); search.current?.focus() }}><X size={18} aria-hidden="true" /></button>}
        </div>
        <p role="status" className="text-sm leading-7 text-slate-700">{(query.trim() || group) && (topics.length
          ? `${topics.length.toLocaleString('fa-IR')} موضوع پیدا شد` : 'موضوعی پیدا نشد. عبارت کوتاه‌تری بنویسید یا با پشتیبانی تماس بگیرید.')}</p>
      </div>
    </header>
    {!query.trim() && <nav aria-labelledby="help-quick-actions" className="mt-8 rounded-3xl border border-slate-200 bg-white p-5 lg:p-6">
      <h2 id="help-quick-actions" className="text-base font-black text-slate-900">راه‌های پشتیبانی و پیگیری</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {[
          { to: ROUTES.contact, label: 'تماس با پشتیبانی', hint: 'راه‌های ارتباطی اعلام‌شدهٔ فروشگاه' },
          { to: ROUTES.orders, label: 'پیگیری سفارش‌های من', hint: 'مشاهدهٔ وضعیت سفارش پس از ورود' },
          { to: ROUTES.helpTopic('returns-support'), label: 'راهنمای مرجوعی کالا', hint: 'مراحل پیگیری و شرایط اعلام‌شده' },
        ].map(({ to, label, hint }) => (
          <li key={to}>
            <Link to={to} className="group flex h-full min-h-12 items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 hover:border-brand-200 hover:bg-brand-50/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800">
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-900">{label}</span>
                <span className="mt-1 block text-xs leading-5 text-slate-600">{hint}</span>
              </span>
              <ArrowLeft size={16} aria-hidden="true" className="shrink-0 text-brand-800" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>}
    <nav id="help-results" aria-labelledby="help-topics-title" className="mt-8">
      <h2 id="help-topics-title" className="text-base font-black text-slate-900">موضوع‌های راهنما</h2>
      <div role="group" aria-label="دسته‌بندی راهنماها" className="mt-3 flex flex-wrap gap-2">
        {[null, ...groups].map(item => <button key={item?.label ?? 'all'} type="button"
          onClick={() => { setGroup(item); setQuery('') }} aria-pressed={item === group && !query.trim()}
          className="min-h-11 rounded-full border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:border-brand-600 focus-visible:outline-2 focus-visible:outline-brand-800 aria-pressed:border-brand-800 aria-pressed:bg-brand-800 aria-pressed:text-white">
          {item?.label ?? 'همه'}
        </button>)}
      </div>
      <ol className="mt-4 grid gap-3 sm:grid-cols-2">
        {topics.map(topic => <li key={topic.slug}>
          <Link to={ROUTES.helpTopic(topic.slug)} className="group flex h-full items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-brand-200 hover:bg-brand-50/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800">
            <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-black text-brand-900">{(editorialTopics.indexOf(topic) + 1).toLocaleString('fa-IR')}</span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-black text-slate-900">{topic.title}</span><span className="mt-1 block text-xs leading-6 text-slate-600">{topic.summary}</span></span>
            <ArrowLeft size={16} aria-hidden="true" className="mt-1 shrink-0 text-brand-800" />
          </Link>
        </li>)}
      </ol>
    </nav>
    {!topics.length && <Link to={ROUTES.contact} className="mt-3 inline-flex min-h-11 items-center font-bold text-brand-800 underline">تماس با پشتیبانی</Link>}
    <div className="mt-10"><SupplierContactCard /></div>
  </article>
}

/** Next passes `slug` itself (no react-router <Route> exists there); the client router supplies it via the URL. */
export function HelpTopicPage({ slug: slugProp, editorialTopics = HELP_TOPICS }: { slug?: string; editorialTopics?: readonly HelpTopic[] } = {}) {
  const params = useParams<{ slug: string }>()
  const slug = slugProp ?? params.slug ?? ''
  const navigate = useNavigate()
  const helperEnabled = useHelperEnabled()
  const topic = editorialTopics.find(item => item.slug === slug)
  if (!topic) return <NotFoundPage />
  const index = editorialTopics.findIndex(item => item.slug === topic.slug)
  const tour = helperEnabled && topic.tour ? tourById(topic.tour) : undefined
  const related = topic.related.map(slug => editorialTopics.find(item => item.slug === slug)).filter((item): item is HelpTopic => item !== undefined)
  return <article className="mx-auto max-w-[860px] px-4 py-12 lg:px-6 lg:py-16">
    <nav aria-label="مسیر صفحه" className="text-xs text-slate-500">
      <Link to={ROUTES.help} className="font-bold hover:text-brand-800">مرکز راهنمای مشتری</Link>
      <span aria-hidden="true"> / </span><span aria-current="page">{topic.title}</span>
    </nav>
    <header className="mt-4">
      <p className="text-xs font-bold text-brand-800">راهنمای {(index + 1).toLocaleString('fa-IR')} از {editorialTopics.length.toLocaleString('fa-IR')}</p>
      <h1 className="mt-1 text-xl font-black text-slate-900 lg:text-2xl">{topic.title}</h1>
      <p className="mt-3 text-sm leading-7 text-slate-600 [overflow-wrap:anywhere]"><IntroText fallback={topic.summary} /></p>
      {tour && <div className="mt-4 rounded-3xl border border-brand-200 bg-brand-50 p-4">
        <p className="text-sm font-black text-brand-950">راهنمای روی صفحه</p>
        <p className="mt-1 text-sm leading-7 text-brand-950">راهنما جای هر دکمه را در فروشگاه نشان می‌دهد. انتخاب و ثبت هر مرحله با شماست.</p>
        <button type="button" onClick={() => { startTour(tour.id); void navigate(tour.start) }} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-brand-700 px-5 text-sm font-black text-white hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800"><MousePointerClick size={16} aria-hidden="true" />نمایش روی صفحه: {tour.title}</button>
      </div>}
      <Link data-help="topic-action" to={topic.action.to} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-slate-900 px-5 text-sm font-bold text-white hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-800">
        {topic.action.label}<ArrowLeft size={16} aria-hidden="true" />
      </Link>
    </header>
    {topic.sections.length > 1 && <nav aria-label="در این راهنما" className="mt-6 rounded-2xl bg-slate-50 px-5 py-4">
      <h2 className="text-sm font-black text-slate-900">در این راهنما</h2>
      <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
        {topic.sections.map((section, i) => <li key={section.heading}><a href={`#${topic.slug}-s${i}`} className="inline-flex min-h-11 items-center text-sm font-bold leading-6 text-brand-800 hover:underline">{section.heading}</a></li>)}
        {Boolean(topic.faq?.length) && <li><a className="inline-flex min-h-11 items-center text-sm font-bold text-brand-800 hover:underline" href={`#${topic.slug}-faq`}>پرسش‌های پرتکرار</a></li>}
      </ul>
    </nav>}
    <div className="mt-8 grid gap-5">
      {topic.sections.map((section, i) => <Section key={section.heading} section={section} id={`${topic.slug}-s${i}`} />)}
      <Faq topic={topic} />
    </div>
    {topic.slug === 'returns-support' && <p className="mt-6 text-sm leading-7">
      <Link to={ROUTES.terms} className="font-bold text-slate-900 underline underline-offset-4">قوانین و شرایط فروش</Link>
    </p>}
    {related.length > 0 && <nav aria-label="راهنماهای مرتبط" className="mt-8">
      <h2 className="text-base font-black text-slate-900">راهنماهای مرتبط</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {related.map(item => <li key={item.slug}><Link to={ROUTES.helpTopic(item.slug)} className="inline-flex min-h-11 items-center rounded-full border border-slate-200 px-4 text-sm font-bold hover:border-brand-200 hover:bg-brand-50">{item.title}</Link></li>)}
      </ul>
    </nav>}
    <div className="mt-10"><SupplierContactCard /></div>
  </article>
}
