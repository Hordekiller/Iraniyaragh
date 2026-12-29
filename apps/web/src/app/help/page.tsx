import { IntroProvider } from '../../components/legal/PublishedIntro'
import { HelpPage } from '../../views/HelpPage'
import { type SearchParams } from '../../server/policy'
import { pageMetadata, pageSeo } from '../../server/seo-pages'
import { JsonLd, breadcrumb, webpageJsonLd } from '../../server/structured-data'

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return pageMetadata('help', {
    title: 'مرکز راهنمای مشتری',
    description: 'راهنمای گام‌به‌گام ورود، خرید، پرداخت، پیگیری سفارش و سفارش ساخت درب در ایرانی یراق.',
    path: '/help', indexable: Object.keys(await searchParams).length === 0,
  })
}
export default async function Page() { return <><JsonLd data={[webpageJsonLd({ title: 'مرکز راهنمای مشتری', description: 'راهنمای خرید و استفاده از خدمات ایرانی یراق', path: '/help', type: 'CollectionPage' }), breadcrumb([{ name: 'خانه', path: '/' }, { name: 'مرکز راهنمای مشتری', path: '/help' }])]} /><IntroProvider value={(await pageSeo('help')).intro}><HelpPage /></IntroProvider></> }
