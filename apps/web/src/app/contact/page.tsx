import { storefrontFooter } from '../../server/storefront-footer'
import { IntroProvider } from '../../components/legal/PublishedIntro'
import { ContactPage } from '../../views/StoreInfoPages'
import { STORE_PAGES } from '../../lib/store-pages'
import { type SearchParams } from '../../server/policy'
import { pageMetadata, resolvedPageSeo } from '../../server/seo-pages'
import { JsonLd, breadcrumb, organizationJsonLd, websiteJsonLd, webpageJsonLd } from '../../server/structured-data'

const info = STORE_PAGES.contact
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return pageMetadata('contact', { ...info, indexable: Object.keys(await searchParams).length === 0 })
}
export default async function Page() {
  const [seo, footer] = await Promise.all([resolvedPageSeo('contact', info), storefrontFooter()])
  return <><JsonLd data={[organizationJsonLd(footer.identity), websiteJsonLd(), webpageJsonLd(seo), breadcrumb([{ name: 'خانه', path: '/' }, { name: info.title, path: info.path }])]} /><IntroProvider value={seo.intro}><ContactPage /></IntroProvider></>
}
