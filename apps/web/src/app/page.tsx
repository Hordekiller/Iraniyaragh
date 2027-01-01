import { storefrontFooter } from '../server/storefront-footer'
import { Suspense } from 'react'
import { HomeHighlightsFeed } from '../components/content/HomeHighlights'
import { JsonLd, organizationJsonLd, websiteJsonLd } from '../server/structured-data'
import { HomePage } from '../views/HomePage'
import { firstLiveBlogPage } from '../server/blog'
import { homeBanners, homeCatalog, homeHero, homeHighlights } from '../server/catalog'
import { type SearchParams } from '../server/policy'
import { pageMetadata } from '../server/seo-pages'

export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Resolve public data before headers: an API outage cannot become an indexable 200 shell.
  await homeCatalog()
  return pageMetadata('home', { title: 'فروشگاه تخصصی یراق‌آلات کابینت و ابزار', description: 'خرید آنلاین یراق‌آلات تخصصی کابینت و ابزار از ایرانی یراق؛ مشخصات، قیمت و وضعیت موجودی هر کالا و سفارش ساخت درب با اندازهٔ دلخواه.', path: '/', indexable: Object.keys(await searchParams).length === 0 })
}
async function HomepageHighlightsSlot() {
  return <HomeHighlightsFeed initialHighlights={await homeHighlights()} />
}
export default async function Page() {
  const [catalog, blog, hero, banners, footer] = await Promise.all([homeCatalog(), firstLiveBlogPage(), homeHero(), homeBanners(), storefrontFooter()])
  return <><JsonLd data={[organizationJsonLd(footer.identity), websiteJsonLd()]} /><HomePage initialCatalog={catalog} initialBanners={banners} initialHeroSlides={hero} latestArticles={blog?.items.slice(0, 3)} highlightsSlot={<Suspense fallback={null}><HomepageHighlightsSlot /></Suspense>} /></>
}
