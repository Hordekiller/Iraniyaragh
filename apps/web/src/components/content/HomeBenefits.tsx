import type { HomepageBenefit } from '@iranyaragh/contracts'
import { Headphones, PackageCheck, Store } from 'lucide-react'
import { Link } from 'react-router-dom'

const icons: Record<HomepageBenefit['id'], typeof Headphones> = { consultation: Headphones, 'local-online': Store, project: PackageCheck }

export function HomeBenefits({ benefits }: { benefits: HomepageBenefit[] }) {
  const published = Array.isArray(benefits) ? benefits.filter(item => item?.enabled === true && Object.hasOwn(icons, item.id) && ["/help", "/about", "/contact"].includes(item.href) && typeof item.title === "string" && typeof item.subtitle === "string") : []
  if (!published.length) return null
  return <section className="mx-auto max-w-[1280px] px-4 lg:px-6 mt-4" aria-label="مزیت‌های ایرانی یراق">
    <ul className="grid auto-rows-fr grid-cols-3 gap-2 lg:gap-4">
      {published.map(item => {
        const Icon = icons[item.id]
        return <li key={item.id} className="min-w-0">
          <Link to={item.href} className="flex h-full min-h-24 flex-col items-center justify-center gap-1 rounded-xl border border-brand-100 bg-brand-50 p-2 text-center text-brand-900 hover:border-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700 lg:p-4">
            <Icon size={25} aria-hidden="true" className="shrink-0 text-brand-700" />
            <span className="text-[11px] font-black leading-5 [overflow-wrap:anywhere] sm:text-sm">{item.title}</span>
            <span className="text-[10px] leading-5 text-slate-700 [overflow-wrap:anywhere] sm:text-xs">{item.subtitle}</span>
          </Link>
        </li>
      })}
    </ul>
  </section>
}
