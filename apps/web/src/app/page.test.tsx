import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { HomepageBannerPublic } from '@iranyaragh/contracts'
import { homeCatalog, homeHero } from '../server/catalog'
import { firstLiveBlogPage } from '../server/blog'
import { HomePage, type HomeCatalog } from '../views/HomePage'
import Page from './page'
import { storefrontFooter } from '../server/storefront-footer'
import { organizationJsonLd } from '../server/structured-data'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'

vi.mock('../server/catalog', () => ({ homeCatalog: vi.fn(), homeBanners: vi.fn(async () => []), homeHero: vi.fn(), homeHighlights: vi.fn() }))
vi.mock('../server/storefront-footer', () => ({ storefrontFooter: vi.fn() }))
vi.mock('../server/blog', () => ({ firstLiveBlogPage: vi.fn() }))
vi.mock('../server/structured-data', () => ({ JsonLd: () => null, organizationJsonLd: vi.fn(), websiteJsonLd: vi.fn() }))
// Test the real async route boundary separately from the real hydrated HomePage.
vi.mock('../views/HomePage', () => ({
  HomePage: vi.fn(({ initialHeroSlides }: { initialHeroSlides: HomepageBannerPublic[] | null }) => <h1>{initialHeroSlides?.[0]?.title ?? 'fallback'}</h1>),
}))

const identity = { footerTagline: 'عبارت آزمایشی', organizationDescription: 'معرفی آزمایشی فروشگاه' }
vi.mocked(storefrontFooter).mockResolvedValue({ ...defaultStorefrontFooter(), identity })

const catalog: HomeCatalog = { categories: [], categoryCollections: [] }
const slide: HomepageBannerPublic = { id: 'hero-1', title: 'عنوان مدیر فروشگاه', subtitle: null, ctaLabel: 'مشاهده', href: '/search', imageAlt: 'یراق', desktopImage: { url: '/hero.webp', width: 1200, height: 600 }, mobileImage: null }

describe('homepage server route', () => {
  it('starts the optional hero read concurrently with catalog and blog and passes the exact snapshot', async () => {
    let release!: (value: Awaited<ReturnType<typeof homeCatalog>>) => void
    vi.mocked(homeCatalog).mockReturnValue(new Promise(resolve => { release = resolve }))
    vi.mocked(homeHero).mockResolvedValue([slide])
    vi.mocked(firstLiveBlogPage).mockResolvedValue(null)
    const page = Page()
    expect(homeHero).toHaveBeenCalledTimes(1)
    expect(storefrontFooter).toHaveBeenCalledTimes(1)
    expect(firstLiveBlogPage).toHaveBeenCalledTimes(1)
    release({ categories: [], categoryCollections: [] })
    render(await page)
    expect(organizationJsonLd).toHaveBeenCalledWith(identity)
    expect(vi.mocked(HomePage).mock.calls[0]?.[0]).toMatchObject({ initialCatalog: catalog, initialBanners: [], initialHeroSlides: [slide] })
    expect(screen.getByRole('heading', { level: 1, name: slide.title })).toBeVisible()
  })

  it.each([{ snapshot: [] }, { snapshot: null }])('passes empty and failed snapshots unchanged ($snapshot)', async ({ snapshot }) => {
    vi.mocked(homeCatalog).mockResolvedValue({ categories: [], categoryCollections: [] })
    vi.mocked(homeHero).mockResolvedValue(snapshot)
    vi.mocked(firstLiveBlogPage).mockResolvedValue(null)
    render(await Page())
    expect(vi.mocked(HomePage).mock.calls[0]?.[0]?.initialHeroSlides).toEqual(snapshot)
    expect(screen.getByRole('heading', { level: 1, name: 'fallback' })).toBeVisible()
  })
})
