import { ContactPage } from '../../views/StoreInfoPages'
import { STORE_PAGES } from '../../lib/store-pages'
import { type SearchParams } from '../../server/policy'
import { pageMetadata } from '../../server/seo-pages'
import { JsonLd, breadcrumb, organizationJsonLd, websiteJsonLd, webpageJsonLd } from '../../server/structured-data'

const info = STORE_PAGES.contact
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return pageMetadata('contact', { ...info, indexable: Object.keys(await searchParams).length === 0 })
}
export default function Page() {
  return <><JsonLd data={[organizationJsonLd(), websiteJsonLd(), webpageJsonLd(info), breadcrumb([{ name: 'خانه', path: '/' }, { name: info.title, path: info.path }])]} /><ContactPage /></>
}
