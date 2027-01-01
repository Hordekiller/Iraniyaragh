import { IntroProvider } from '../../components/legal/PublishedIntro'
import { publishedHelpTopics } from '../../server/help-editorial'
import { HelpPage } from '../../views/HelpPage'
import { type SearchParams } from '../../server/policy'
import { pageMetadata, resolvedPageSeo } from '../../server/seo-pages'
import { JsonLd, breadcrumb, webpageJsonLd } from '../../server/structured-data'

const info = {
  title: 'مرکز راهنمای مشتری',
  description: 'راهنمای گام‌به‌گام ورود، خرید، پرداخت، پیگیری سفارش و سفارش ساخت درب در ایرانی یراق.',
  path: '/help',
  type: 'CollectionPage' as const,
}
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return pageMetadata('help', { ...info, indexable: Object.keys(await searchParams).length === 0 })
}
export default async function Page() {
  const editorialTopics = await publishedHelpTopics()
  const seo = await resolvedPageSeo('help', info)
  return <><JsonLd data={[webpageJsonLd(seo), breadcrumb([{ name: 'خانه', path: '/' }, { name: 'مرکز راهنمای مشتری', path: '/help' }])]} /><IntroProvider value={seo.intro}><HelpPage editorialTopics={editorialTopics} /></IntroProvider></>
}
