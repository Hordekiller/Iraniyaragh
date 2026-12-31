'use client'

import type { BlogPublicSummary, HomepageBenefit } from '@iranyaragh/contracts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { HomeMobileSearch } from '../components/search/HomeMobileSearch'
import { HomeBenefits } from '../components/content/HomeBenefits'
import { homepageRootCategories } from '../services/catalog/homepage-categories'
import { CategoryGrid } from '../components/catalog/CategoryGrid'
import { HomeHighlightsFeed } from '../components/content/HomeHighlights'
import { HomeBanners } from '../components/content/HomeBanners'
import { HeroSlider } from '../components/content/HeroSlider'
import { NewsletterStatus } from '../components/content/NewsletterStatus'
import { HomeBlogSection } from '../components/content/HomeBlogSection'
import { ProductCarousel } from '../components/product/ProductCarousel'
import { verifiedDiscountPercent } from '../lib/discount'
import type { HomepageBannerPublic } from '@iranyaragh/contracts'
import { ROUTES } from '../lib/routes'
import { SECTION_IDS } from '../lib/site-config'
import type { CatalogCategory, CatalogProduct } from '../services/catalog/types'
import { useCatalogApi } from '../state/catalog-context'

type HomePageLocationState = { scrollToCategories?: boolean }
type HomeCategoryCollection = { category: CatalogCategory; sortBy: 'NEWEST' | 'BESTSELLING'; products: CatalogProduct[] | null }
export type HomeCatalog = {
  categories: CatalogCategory[] | null
  categoryCollections: HomeCategoryCollection[]
  benefits?: HomepageBenefit[]
}
const fixtureCatalogEnabled = process.env.NEXT_PUBLIC_FIXTURE_CATALOG === 'true'
const HOME_PRODUCT_LIMIT = 8

export function HomePage({ initialCatalog, initialHeroSlides, latestArticles = [], highlightsSlot }: { initialCatalog?: HomeCatalog; initialHeroSlides?: HomepageBannerPublic[] | null; latestArticles?: BlogPublicSummary[]; highlightsSlot?: ReactNode } = {}) {
  const api = useCatalogApi()
  const navigate = useNavigate()
  const location = useLocation()
  const handledKeyRef = useRef<string | null>(null)
  const [catalog, setCatalog] = useState<HomeCatalog | null>(initialCatalog ?? null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(!initialCatalog)
  const [attempt, setAttempt] = useState(0)
  const [banners, setBanners] = useState<HomepageBannerPublic[] | null>(api.getHomepageBanners ? null : [])
  const [clientHeroSlides, setClientHeroSlides] = useState<HomepageBannerPublic[] | null>(null)
  // undefined: legacy client entry has not received a server snapshot. null:
  // the server attempted the read and the bundled fallback must stay in place.
  // [] is an explicitly empty published configuration; do not resurrect slides.
  const heroSlides = initialHeroSlides === undefined ? clientHeroSlides : initialHeroSlides

  useEffect(() => {
    if (initialHeroSlides !== undefined || !api.getHomepageHero) return
    let cancelled = false
    void api.getHomepageHero()
      .then(items => { if (!cancelled) setClientHeroSlides(items) })
      .catch(() => { /* keep the bundled cabinet-hardware slides available */ })
    return () => { cancelled = true }
  }, [api, initialHeroSlides])

  useEffect(() => {
    if (!api.getHomepageBanners) return
    let cancelled = false
    api.getHomepageBanners().then(
      items => { if (!cancelled) setBanners(items) },
      () => { if (!cancelled) setBanners([]) }, // decorative content: fail closed, never show placeholders
    )
    return () => { cancelled = true }
  }, [api, attempt])

  useEffect(() => {
    const state = location.state as HomePageLocationState | null
    if (!catalog?.categories || !state?.scrollToCategories || handledKeyRef.current === location.key) return
    handledKeyRef.current = location.key
    document.getElementById(SECTION_IDS.categories)?.scrollIntoView({ behavior: 'smooth' })
    void navigate(ROUTES.home, { replace: true, state: {} })
  }, [location.state, location.key, navigate, catalog])

  useEffect(() => {
    let cancelled = false
    let request = 0
    const refresh = () => {
      const current = ++request
      setLoading(true)
      setError(false)
      void Promise.allSettled([
        api.listCategories(),
        api.getHomepageCollections(),
      ]).then(async ([categoriesResult, collectionsResult]) => {
        if (cancelled || current !== request) return

        const categories = categoriesResult.status === 'fulfilled'
          ? homepageRootCategories(categoriesResult.value)
          : null
        const settings = collectionsResult.status === 'fulfilled' ? collectionsResult.value : null
        const configuredSections = settings?.sections ?? []

        const categoryCollections = await Promise.all(configuredSections.map(async section => {
          const category = (categoriesResult.status === 'fulfilled' ? categoriesResult.value : []).find(item => item.id === section.categoryId)
          if (!category) return null
          try {
            const result = await api.listProducts({ categoryId: category.id, sortBy: section.sortBy === 'BESTSELLING' ? 'popular' : 'newest', perPage: HOME_PRODUCT_LIMIT })
            return { category, sortBy: section.sortBy, products: result.items }
          } catch {
            return { category, sortBy: section.sortBy, products: null }
          }
        }))
        if (cancelled || current !== request) return

        setCatalog({ categories, categoryCollections: categoryCollections.filter((item): item is HomeCategoryCollection => item !== null), benefits: settings?.benefits })
        setError(categories === null || settings === null || categoryCollections.some(collection => collection?.products === null || collection === null))
        setLoading(false)
      })
    }
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    if (!initialCatalog || attempt > 0) refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [api, attempt, initialCatalog])

  function retry() {
    setError(false)
    setCatalog(null)
    setAttempt(current => current + 1)
  }

  const rootCategories = catalog?.categories ?? []
  // Genuine promotions only: products whose catalog price is verifiably below their recorded previous price.
  const offerProducts = [...new Map((catalog?.categoryCollections ?? []).flatMap(item => item.products ?? [])
    .filter(product => verifiedDiscountPercent(product) !== null).map(product => [product.id, product])).values()]
  const bannerBlock = <HomeBanners key="home-banners" banners={(banners ?? []).filter(banner => banner.placement === undefined)} loading={banners === null} />
  const placedBanners = (banners ?? []).filter(banner => banner.placement === 'AFTER_RAILS' || banner.placement === 'AFTER_SCREWS')
  // Anchor to existing category slugs, not array indices or names. If the
  // operator removes the corresponding carousel, keep the enabled banner at the end.
  const categorySlugForBanner = (banner: HomepageBannerPublic) => banner.placement === 'AFTER_RAILS' ? 'drawer-slides' : 'screws-and-wall-plugs'
  const bannerFor = (banner: HomepageBannerPublic) => <HomeBanners key={`home-placed-${banner.id}`} banners={[banner]} standalone />
  const offersBlock = offerProducts.length > 0 ? (
    <ProductCarousel showEndMoreLink homeQuickAdd key="home-offers" id="home-offers" variant="offer" title="پیشنهادهای ویژه" description="کالاهایی که قیمت فعلی‌شان از قیمت قبلی ثبت‌شده کمتر است" products={offerProducts} moreHref={ROUTES.search} />
  ) : null

  return (
    <div>
      {fixtureCatalogEnabled && (
        <div className="max-w-[1280px] mx-auto px-4 lg:px-6 pt-4" role="note">
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950">
            پیش‌نمایش دمو: نام کالا، قیمت، موجودی، امتیاز و تخفیف این صفحه دادهٔ واقعی فروشگاه نیست.
          </p>
        </div>
      )}
      <HomeMobileSearch />
      <section className="max-w-[1280px] mx-auto px-4 lg:px-6 pt-4 lg:pt-6">
        <HeroSlider banners={heroSlides ?? undefined} />
      </section>

      {catalog?.benefits && <HomeBenefits benefits={catalog.benefits} />}

      {error && (
        <div className="max-w-[1280px] mx-auto px-4 lg:px-6 mt-8" role="alert">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-800">
            <p>بخشی از اطلاعات فروشگاه دریافت نشد. اطلاعات ناموفق به‌صورت نمونه نمایش داده نمی‌شود.</p>
            <button type="button" onClick={retry} className="mt-3 rounded-xl bg-red-800 px-4 py-2 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-800 focus-visible:ring-offset-2">تلاش دوباره</button>
          </div>
        </div>
      )}
      {loading && !catalog && <p className="max-w-[1280px] mx-auto px-4 lg:px-6 mt-8 text-slate-600" role="status">در حال دریافت کاتالوگ...</p>}

      {catalog && (
          <section id={SECTION_IDS.categories} className="max-w-[1280px] mx-auto px-4 lg:px-6 mt-6 lg:mt-10" aria-labelledby="home-categories-title">
            <h2 id="home-categories-title" className="text-lg lg:text-2xl font-black text-slate-900">دسته‌بندی کالاها</h2>
            {catalog.categories === null ? (
              <p className="mt-4 text-sm text-slate-600">دسته‌بندی‌ها فعلاً در دسترس نیستند.</p>
            ) : rootCategories.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">هنوز دسته‌بندی منتشرشده‌ای وجود ندارد.</p>
            ) : (
              <CategoryGrid categories={rootCategories} compact />
            )}
          </section>
      )}

      {highlightsSlot ?? <HomeHighlightsFeed />}

      {catalog && (
          <div className="max-w-[1280px] mx-auto px-4 lg:px-6 pb-10 lg:pb-16">
            {catalog.categoryCollections.flatMap(({ category, sortBy, products }, index) => [products === null ? (
              <section key={category.id} className="mt-10 rounded-2xl border border-slate-200 bg-white p-5" aria-label={`محصولات ${category.name}`}>
                <h2 className="font-black text-slate-900">محصولات {category.name}</h2>
                <p className="mt-2 text-sm text-slate-600">کالاهای این دسته فعلاً دریافت نشدند.</p>
              </section>
            ) : products.length === 0 ? null : (
              <ProductCarousel showEndMoreLink homeQuickAdd key={category.id} id={`home-category-${category.slug}`} title={sortBy === 'BESTSELLING' ? `پرفروش‌های ${category.name}` : `جدیدترین ${category.name}`} description={sortBy === 'BESTSELLING' ? 'بر پایهٔ فروش ثبت‌شده و منهای مرجوعی‌های ثبت‌شده' : 'جدیدترین کالاهای منتشرشده در این دسته'} products={products} moreHref={ROUTES.category(category.slug)} />
            ), ...(index === 0 ? [bannerBlock, offersBlock] : []),
              ...placedBanners.filter(banner => categorySlugForBanner(banner) === category.slug).map(bannerFor)])}
            {catalog.categoryCollections.length === 0 && <>{bannerBlock}{offersBlock}</>}
            {placedBanners.filter(banner => !catalog.categoryCollections.some(({ category }) => category.slug === categorySlugForBanner(banner))).map(bannerFor)}
          </div>
      )}
      <HomeBlogSection posts={latestArticles} />
      <NewsletterStatus />
    </div>
  )
}
