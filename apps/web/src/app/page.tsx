import { JsonLd, organizationJsonLd, websiteJsonLd } from '../server/structured-data'
import { HomePage } from '../views/HomePage'
import { firstLiveBlogPage } from '../server/blog'
import { homeCatalog } from '../server/catalog'
import { type SearchParams } from '../server/policy'
import { pageMetadata } from '../server/seo-pages'

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Resolve public data before headers: an API outage cannot become an indexable 200 shell.
  await homeCatalog()
  return pageMetadata('home', { title: 'فروشگاه تخصصی یراق‌آلات کابینت و ابزار', description: 'خرید آنلاین یراق‌آلات تخصصی کابینت و ابزار از ایرانی یراق؛ مشخصات، قیمت و وضعیت موجودی هر کالا و سفارش ساخت درب با اندازهٔ دلخواه.', path: '/', indexable: Object.keys(await searchParams).length === 0 })
}
export default async function Page() {
  const [catalog, blog] = await Promise.all([homeCatalog(), firstLiveBlogPage()])
  return <><JsonLd data={[organizationJsonLd(), websiteJsonLd()]} /><HomePage initialCatalog={catalog} latestArticles={blog?.items.slice(0, 3)} /></>
}
