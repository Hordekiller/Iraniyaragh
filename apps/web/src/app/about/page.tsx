import { IntroProvider } from '../../components/legal/PublishedIntro'
import { AboutPage } from '../../views/StoreInfoPages'
import { STORE_PAGES } from '../../lib/store-pages'
import { type SearchParams } from '../../server/policy'
import { pageMetadata, resolvedPageSeo } from '../../server/seo-pages'
import { JsonLd, breadcrumb, organizationJsonLd, websiteJsonLd, webpageJsonLd } from '../../server/structured-data'

const info = STORE_PAGES.about
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return pageMetadata('about', { ...info, indexable: Object.keys(await searchParams).length === 0 })
}
export default async function Page() {
  const seo = await resolvedPageSeo('about', info)
  return <><JsonLd data={[organizationJsonLd(), websiteJsonLd(), webpageJsonLd(seo), breadcrumb([{ name: 'خانه', path: '/' }, { name: info.title, path: info.path }])]} /><IntroProvider value={seo.intro}><AboutPage /></IntroProvider></>
}
