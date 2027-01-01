import { renderToString } from 'react-dom/server'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { CatalogProvider } from '../state/CatalogProvider'
import type { CatalogApi, CatalogCategory, CatalogProduct } from '../services/catalog/types'
import type { HomepageBannerPublic, HomepageBenefit } from '@iranyaragh/contracts'
import { HomeBenefits } from '../components/content/HomeBenefits'
import { HomePage } from './HomePage'
import { HomeHighlightsFeed } from '../components/content/HomeHighlights'

const PRODUCT: CatalogProduct = {
  id: 'product-1',
  slug: 'published-product',
  name: 'کالای منتشرشده',
  brand: null,
  category: { id: 'category-1', name: 'یراق کابینت', slug: 'cabinet' },
  image: '/images/tool2.jpg',
  media: [],
  variants: [],
  description: null,
  price: { amount: '1000000', currency: 'IRR' },
  oldPrice: null,
  rating: null,
  reviews: 0,
  stockStatus: 'UNKNOWN',
  badge: null,
}

function catalogApi(overrides: Partial<CatalogApi> = {}): CatalogApi {
  return {
    listCategories: vi.fn(async () => [{ id: 'category-1', parentId: null, name: 'یراق کابینت', slug: 'cabinet', productCount: 1, image: '' }]),
    getHomepageCollections: vi.fn(async () => ({ version: 1, updatedAt: null, sections: [{ categoryId: 'category-1', sortBy: 'NEWEST' as const }] })),
    listProducts: vi.fn(async () => ({ items: [PRODUCT], meta: { page: 1, perPage: 24, total: 1, pages: 1 } })),
    getProductBySlug: vi.fn(async () => PRODUCT),
    ...overrides,
  }
}

function renderHome(api: CatalogApi, highlightsSlot?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <CatalogProvider api={api}>
        <Routes>
          <Route path="/" element={<HomePage highlightsSlot={highlightsSlot} />} />
          <Route path="/categories/:slug" element={<span>صفحه دسته</span>} />
          <Route path="/products/:slug" element={<span>صفحه محصول</span>} />
          <Route path="/search" element={<span>صفحه جستجو</span>} />
        </Routes>
      </CatalogProvider>
    </MemoryRouter>,
  )
}

describe('HomePage', () => {
  it('keeps the four mid-page banners separate from the editable top slider', async () => {
    const slide = (id: string): HomepageBannerPublic => ({ id, title: id, subtitle: null, ctaLabel: 'مشاهده', href: '/search', imageAlt: id, desktopImage: { url: `/images/${id}.webp`, width: 1200, height: 600 }, mobileImage: null })
    renderHome(catalogApi({
      getHomepageBanners: vi.fn(async () => ['بنر ۱', 'بنر ۲', 'بنر ۳', 'بنر ۴'].map(slide)),
      getHomepageHero: vi.fn(async () => [slide('اسلاید مستقل')]),
    }))
    expect(await screen.findByRole('heading', { name: 'اسلاید مستقل' })).toBeInTheDocument()
    const grid = await screen.findByRole('region', { name: 'پیشنهادهای ویژه فروشگاه' })
    expect(within(grid).getAllByRole('link')).toHaveLength(4)
    expect(within(grid).queryByText('اسلاید مستقل')).toBeNull()
  })

  it('renders live highlight circles only and leaves video unloaded until selection', async () => {
    const getHomepageHighlights=vi.fn(async()=>[{id:'g',title:'آموزش نصب',coverUrl:'/media/cover.webp',slides:[{id:'s',kind:'VIDEO' as const,url:'/media/clip.mp4',posterUrl:'/media/poster.jpg',alt:'آموزش'}]}])
    const {container}=renderHome(catalogApi({getHomepageHighlights}))
    const section=await screen.findByRole('region',{name:'استوری و هایلایت'})
    expect(within(section).getByRole('button',{name:'آموزش نصب'})).toBeInTheDocument()
    expect(container.querySelector('video[src="/media/clip.mp4"]')).toBeNull()
    expect(getHomepageHighlights).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('region',{name:'دسته‌بندی کالاها'})).toBeInTheDocument()
  })
  it('uses server snapshot without a duplicate mount request, including empty feeds',async()=>{
    const feed=vi.fn(async()=>[])
    const initial=[{id:'g',title:'آموزش',coverUrl:'/media/cover.webp',slides:[{id:'s',kind:'IMAGE' as const,url:'/media/photo.webp',alt:'آموزش',href:'/products/hinge',ctaLabel:'لولا'}]}]
    const {unmount}=renderHome(catalogApi({getHomepageHighlights:feed}),<HomeHighlightsFeed initialHighlights={initial}/>)
    expect(screen.getByRole('link',{name:'آموزش: لولا'})).toHaveAttribute('href','/products/hinge')
    fireEvent(window,new Event('focus'))
    expect(feed).not.toHaveBeenCalled()
    unmount()
    renderHome(catalogApi({getHomepageHighlights:feed}),<HomeHighlightsFeed initialHighlights={[]}/>)
    expect(screen.queryByRole('region',{name:'استوری و هایلایت'})).toBeNull()
    expect(feed).not.toHaveBeenCalled()
  })
  it('hides highlights when their API is unavailable without disrupting shopping',async()=>{
    renderHome(catalogApi({getHomepageHighlights:vi.fn(async()=>{throw new Error('unavailable')})}))
    expect(await screen.findByRole('link',{name:'یراق کابینت'})).toBeInTheDocument()
    expect(screen.queryByRole('region',{name:'استوری و هایلایت'})).not.toBeInTheDocument()
  })

  it('coalesces repeated focus and revalidates published highlights when returning later',async()=>{
    const now=vi.spyOn(Date,'now')
    try {
      now.mockReturnValue(1000)
      const feed=vi.fn().mockResolvedValueOnce([{id:'g',title:'آموزش',coverUrl:'/media/cover.webp',slides:[{id:'s',kind:'IMAGE',url:'/media/photo.webp',alt:'آموزش'}]}]).mockResolvedValueOnce([])
      renderHome(catalogApi({getHomepageHighlights:feed}))
      expect(await screen.findByRole('region',{name:'استوری و هایلایت'})).toBeInTheDocument()
      fireEvent(window,new Event('focus'));fireEvent(document,new Event('visibilitychange'))
      expect(feed).toHaveBeenCalledTimes(1)
      now.mockReturnValue(31_001)
      fireEvent(window,new Event('focus'));fireEvent(document,new Event('visibilitychange'))
      await waitFor(()=>expect(screen.queryByRole('region',{name:'استوری و هایلایت'})).not.toBeInTheDocument())
      expect(feed).toHaveBeenCalledTimes(2)
      expect(feed.mock.calls[0]?.[0].aborted).toBe(true)
    } finally {now.mockRestore()}
  })
  it('aborts the highlight request when navigating away',()=>{
    const feed=vi.fn<(signal?:AbortSignal)=>Promise<never>>(()=>new Promise<never>(()=>{}))
    const {unmount}=renderHome(catalogApi({getHomepageHighlights:feed}))
    const signal=feed.mock.calls[0]?.[0] as AbortSignal
    expect(signal.aborted).toBe(false)
    unmount()
    expect(signal.aborted).toBe(true)
  })

  it('does not accept stale success or failure from an aborted feed; malformed data hides the section',async()=>{
    const now=vi.spyOn(Date,'now').mockReturnValue(1000)
    try {
      let oldResolve!: (data:unknown)=>void
      let oldReject!: (err:Error)=>void
      const old=new Promise((resolve)=>{oldResolve=resolve})
      const later=new Promise((_resolve,reject)=>{oldReject=reject})
      const feed=vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(later).mockResolvedValueOnce({bad:true})
      renderHome(catalogApi({getHomepageHighlights:feed}))
      now.mockReturnValue(31_001);fireEvent(window,new Event('focus'))
      now.mockReturnValue(61_002);fireEvent(window,new Event('focus'))
      await waitFor(()=>expect(feed).toHaveBeenCalledTimes(3))
      oldResolve([{id:'g',title:'قدیمی',coverUrl:'/photo.webp',slides:[{id:'s',kind:'IMAGE',url:'/photo.webp',alt:'قدیمی'}]}])
      oldReject(new Error('aborted'))
      await waitFor(()=>expect(screen.queryByRole('region',{name:'استوری و هایلایت'})).not.toBeInTheDocument())
    } finally {now.mockRestore()}
  })

  it('renders search before hero, published benefits after hero, roots in configured shopOrder, and highlights after roots', async () => {
    const roots: CatalogCategory[] = [
      { id: 'root-a', parentId: null, name: 'دسته نخست', slug: 'first', productCount: 1, image: '', shopOrder: 2 },
      { id: 'root-b', parentId: null, name: 'دسته دوم', slug: 'second', productCount: 1, image: '', shopOrder: 1 },
      { id: 'child', parentId: 'root-a', name: 'زیردسته', slug: 'child', productCount: 1, image: '' },
    ]
    const benefits: HomepageBenefit[] = [
      { id: 'consultation', title: 'مشاوره', subtitle: 'انتخاب', enabled: true, href: '/help' },
      { id: 'local-online', title: 'غیرفعال', subtitle: 'نباید عرضه شود', enabled: false, href: '/about' },
    ]
    renderHome(catalogApi({ listCategories: vi.fn(async () => roots), getHomepageCollections: vi.fn(async () => ({ version: 1, sections: [], updatedAt: null, benefits })) }), <section aria-label="استوری و هایلایت">اسلایدهای واقعی</section>)
    const search = screen.getByRole('combobox', { name: 'جستجوی کالا در صفحهٔ اصلی' })
    const hero = screen.getByRole('heading', { level: 1 })
    const benefit = await screen.findByRole('region', { name: 'مزیت‌های ایرانی یراق' })
    const categories = screen.getByRole('region', { name: 'دسته‌بندی کالاها' })
    const highlights = screen.getByRole('region', { name: 'استوری و هایلایت' })
    expect(search.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hero.compareDocumentPosition(benefit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(benefit.compareDocumentPosition(categories) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(categories.compareDocumentPosition(highlights) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(categories).getAllByRole('link').map(link => link.textContent)).toEqual(['دسته دوم', 'دسته نخست'])
    expect(within(benefit).getByRole('link')).toHaveAttribute('href', '/help')
    expect(screen.queryByText('غیرفعال')).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'ریل کشو' } })
    fireEvent.submit(search.closest('form')!)
    expect(await screen.findByText('صفحه جستجو')).toBeInTheDocument()
  })

  it('keeps all eight configured carousels and special offers; places the new banners once and retains product repetition', async () => {
    const slugs = ['hinges', 'renamed-rail', 'cabinet-legs', 'adhesives', 'screws-and-wall-plugs', 'angle-brackets-and-connectors', 'cabinet-gas-springs', 'cabinet-magnets']
    const roots = slugs.map((slug, index) => ({ id: `cat-${index}`, name: `دسته ${index}`, slug, parentId: null, productCount: 1, image: '' }))
    const slide = (id: string): HomepageBannerPublic => ({ id, title: id, subtitle: null, ctaLabel: 'مشاهده', href: '/help', imageAlt: id, desktopImage: { url: '/image.webp', width: 1200, height: 600 }, mobileImage: null })
    const html = renderToString(<MemoryRouter><CatalogProvider api={catalogApi()}><HomePage
      initialCatalog={{ categories: roots, categoryCollections: roots.map(category => ({ category, sortBy: 'NEWEST', products: [PRODUCT] })) }}
      initialBanners={[{ ...slide('target'), afterCategoryId: 'cat-1' }, { ...slide('orphan'), placement: 'AFTER_SCREWS' }]}
    /></CatalogProvider></MemoryRouter>)
    expect(html.indexOf('aria-label="target"')).toBeGreaterThan(html.indexOf('جدیدترین دسته 1'))
    expect(html.indexOf('aria-label="target"')).toBeLessThan(html.indexOf('جدیدترین دسته 2'))
    expect(html.indexOf('aria-label="orphan"')).toBeGreaterThan(html.indexOf('جدیدترین دسته 7'))
    expect(html.match(/aria-label="orphan"/g)).toHaveLength(1)
    const offerProduct = { ...PRODUCT, stockStatus: 'IN_STOCK' as const, oldPrice: { amount: '2000000', currency: 'IRR' as const } }
    renderHome(catalogApi({
      listCategories: vi.fn(async () => roots),
      getHomepageCollections: vi.fn(async () => ({ version: 1, sections: roots.map(root => ({ categoryId: root.id, sortBy: 'NEWEST' as const })), updatedAt: null })),
      listProducts: vi.fn(async () => ({ items: [offerProduct], meta: { page: 1, perPage: 8, pages: 1, total: 1 } })),
      getHomepageBanners: vi.fn(async () => [...['بنر۱', 'بنر۲', 'بنر۳', 'بنر۴'].map(slide), { ...slide('همکاری'), placement: 'AFTER_RAILS' as const, afterCategoryId: 'cat-1' }, { ...slide('درب'), afterCategoryId: 'deleted-category', href: '/custom-doors' }]),
    }))
    const rail = await screen.findByRole('region', { name: 'جدیدترین دسته 1' })
    const project = await screen.findByRole('region', { name: 'همکاری' })
    const screws = screen.getByRole('region', { name: 'جدیدترین دسته 4' })
    const doors = screen.getByRole('region', { name: 'درب' })
    expect(rail.compareDocumentPosition(project) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(project.compareDocumentPosition(screws) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: 'جدیدترین دسته 7' }).compareDocumentPosition(doors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screws.compareDocumentPosition(doors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(project).getByRole('link')).toHaveAttribute('href', '/help')
    expect(within(doors).getByRole('link')).toHaveAttribute('href', '/custom-doors')
    expect(within(screen.getByRole('region', { name: 'پیشنهادهای ویژه فروشگاه' })).getAllByRole('link')).toHaveLength(4)
    for (const root of roots) expect(screen.getByRole('region', { name: 'جدیدترین ' + root.name })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'پیشنهادهای ویژه' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /^کالای منتشرشده$/ })).toHaveLength(9)
    for (const [index, slug] of slugs.entries()) {
      const links = screen.getAllByRole('link', { name: 'مشاهده همهٔ جدیدترین دسته ' + index })
      expect(links).toHaveLength(2)
      for (const link of links) expect(link).toHaveAttribute('href', '/categories/' + slug)
      const endLink = links.find(link => link.closest('ul'))
      expect(endLink).toBeDefined()
      expect(endLink!.closest('li')).toBe(endLink!.closest('ul')?.lastElementChild)
    }
    const offerLinks = screen.getAllByRole('link', { name: 'مشاهده همهٔ پیشنهادهای ویژه' })
    expect(offerLinks).toHaveLength(2)
    for (const link of offerLinks) expect(link).toHaveAttribute('href', '/search')
  })

  it('renders SSR highlights independently even when the category request fails', async () => {
    renderHome(catalogApi({ listCategories: vi.fn(async () => { throw new Error('unavailable') }) }), <section aria-label="استوری و هایلایت">هایلایت نمایش داده شود</section>)
    expect(screen.getByRole('region', { name: 'استوری و هایلایت' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('بخشی از اطلاعات فروشگاه دریافت نشد')
    expect(screen.getByRole('region', { name: 'استوری و هایلایت' })).toBeInTheDocument()
  })

  it('renders only products and categories received from the catalog API', async () => {
    const listProducts = vi.fn(async () => ({ items: [PRODUCT], meta: { page: 1, perPage: 8, total: 1, pages: 1 } }))
    renderHome(catalogApi({ listProducts }))

    expect(screen.getByRole('status')).toHaveTextContent('در حال دریافت کاتالوگ')
    expect(await screen.findByRole('link', { name: 'یراق کابینت' })).toHaveAttribute('href', '/categories/cabinet')
    expect(screen.getAllByRole('link', { name: /^کالای منتشرشده$/ })[0]).toHaveAttribute('href', '/products/published-product')
    expect(screen.getByRole('region', { name: 'جدیدترین یراق کابینت' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'کالاهای بعدی در جدیدترین یراق کابینت' })).toBeInTheDocument()
    expect(listProducts).toHaveBeenCalledWith({ categoryId: 'category-1', sortBy: 'newest', perPage: 8 })
    expect(screen.queryByRole('heading', { name: /خبرنامه/ })).not.toBeInTheDocument()
    expect(screen.queryByText('۲۵۰۰')).not.toBeInTheDocument()
  })

  it('shows only 13 roots when the API also returns 76 descendants', async () => {
    const roots: CatalogCategory[] = Array.from({ length: 13 }, (_, index) => ({
      id: `root-${index}`, parentId: null, name: `دسته اصلی ${index}`, slug: `root-${index}`, productCount: 0, image: '',
    }))
    const descendants: CatalogCategory[] = Array.from({ length: 76 }, (_, index) => ({
      id: `child-${index}`, parentId: roots[index % roots.length].id, name: `زیردسته ${index}`, slug: `child-${index}`, productCount: 0, image: '',
    }))
    renderHome(catalogApi({ listCategories: vi.fn(async () => [...descendants, ...roots]) }))

    const section = await screen.findByRole('region', { name: 'دسته‌بندی کالاها' })
    expect(await within(section).findAllByRole('link')).toHaveLength(13)
    expect(within(section).queryByRole('link', { name: /زیردسته/ })).not.toBeInTheDocument()
    expect(within(section).getByRole('link', { name: 'دسته اصلی 0' })).toHaveAttribute('href', '/categories/root-0')
  })

  it('does not fall back to fixture products when the API fails and retries explicitly', async () => {
    const listProducts = vi.fn()
      .mockRejectedValueOnce(new Error('API unavailable'))
      .mockResolvedValue({ items: [PRODUCT], meta: { page: 1, perPage: 8, total: 1, pages: 1 } })
    renderHome(catalogApi({ listProducts }))

    expect(await screen.findByRole('alert')).toHaveTextContent('بخشی از اطلاعات فروشگاه دریافت نشد')
    expect(screen.getByText('کالاهای این دسته فعلاً دریافت نشدند.')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'محصولات یراق کابینت' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }))
    await waitFor(() => expect(listProducts).toHaveBeenCalledTimes(2))
    expect(await screen.findAllByRole('link', { name: /^کالای منتشرشده$/ })).toHaveLength(1)
  })

  it('refreshes configured category products when returning from publishing in another tab', async () => {
    const listProducts = vi.fn()
      .mockResolvedValueOnce({ items: [], meta: { page: 1, perPage: 8, total: 0, pages: 0 } })
      .mockResolvedValue({ items: [PRODUCT], meta: { page: 1, perPage: 8, total: 1, pages: 1 } })
    renderHome(catalogApi({ listProducts }))
    await waitFor(() => expect(listProducts).toHaveBeenCalledTimes(1))
    fireEvent.focus(window)
    expect(await screen.findByRole('link', { name: /^کالای منتشرشده$/ })).toBeInTheDocument()
    expect(listProducts).toHaveBeenCalledWith({ categoryId: 'category-1', sortBy: 'newest', perPage: 8 })
  })

  it('uses the configured bestseller order and never guesses homepage categories', async () => {
    const listProducts = vi.fn(async () => ({ items: [PRODUCT], meta: { page: 1, perPage: 8, total: 1, pages: 1 } }))
    renderHome(catalogApi({
      getHomepageCollections: vi.fn(async () => ({ version: 2, updatedAt: null, sections: [{ categoryId: 'category-1', sortBy: 'BESTSELLING' as const }] })),
      listProducts,
    }))
    expect(await screen.findByRole('region', { name: 'پرفروش‌های یراق کابینت' })).toBeInTheDocument()
    expect(listProducts).toHaveBeenCalledWith({ categoryId: 'category-1', sortBy: 'popular', perPage: 8 })
    expect(screen.queryByRole('region', { name: 'تازه‌ترین کالاها' })).not.toBeInTheDocument()
  })
})

it('hides malformed benefits and rejects external destinations without leaving an empty region', () => {
  const unsafe = { id: 'project', enabled: true, title: 'پروژه', subtitle: 'راهنما', href: '//example.invalid' }
  const { rerender } = render(<MemoryRouter><HomeBenefits benefits={[unsafe] as unknown as HomepageBenefit[]} /></MemoryRouter>)
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByRole('region')).toBeNull()
  rerender(<MemoryRouter><HomeBenefits benefits={{} as HomepageBenefit[]} /></MemoryRouter>)
  expect(screen.queryByRole('region')).toBeNull()
})
