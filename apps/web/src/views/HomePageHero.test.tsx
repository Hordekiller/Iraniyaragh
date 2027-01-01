import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup, renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { HomepageBannerPublic } from '@iranyaragh/contracts'
import { CatalogProvider } from '../state/CatalogProvider'
import type { CatalogApi } from '../services/catalog/types'
import { defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs'
import { HomePage } from './HomePage'

const slide: HomepageBannerPublic = { id: 'hero-1', title: 'عنوان منتشرشده مدیر فروشگاه', subtitle: 'توضیح واقعی', ctaLabel: 'دیدن کالاها', href: '/search', imageAlt: 'نمای یراق', desktopImage: { url: '/images/hero.webp', width: 1200, height: 600 }, mobileImage: { url: '/images/mobile-hero.webp', width: 480, height: 640 } }

function fixture(initialHeroSlides: HomepageBannerPublic[] | null) {
  const getHomepageHero = vi.fn(async () => [slide])
  const api = { listCategories: vi.fn(async () => []), getHomepageCollections: vi.fn(), getProductBySlug: vi.fn(), listProducts: vi.fn(), getHomepageHero } satisfies CatalogApi
  return {
    getHomepageHero,
    view: <MemoryRouter><CatalogProvider api={api}><HomePage initialCatalog={{ categories: [], categoryCollections: [] }} initialHeroSlides={initialHeroSlides} highlightsSlot={<span />} /></CatalogProvider></MemoryRouter>,
  }
}

describe('homepage initial hero SSR and hydration snapshot', () => {
  it.each([
    { slides: [slide], heading: slide.title },
    { slides: [], heading: defaultStorefrontIdentity().footerTagline },
    { slides: null, heading: 'لولا و یراق کابینت' },
  ])('prints the expected single H1 before JavaScript and skips a duplicate browser request ($heading)', ({ slides, heading }) => {
    const { view, getHomepageHero } = fixture(slides)
    const html = renderToString(view)
    const detached = document.createElement('div')
    detached.innerHTML = html
    expect(detached.querySelectorAll('h1')).toHaveLength(1)
    expect(detached.querySelector('h1')).toHaveTextContent(heading)
    const container = document.body.appendChild(detached)
    const { unmount } = render(view, { container, hydrate: true })
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    expect(getHomepageHero).not.toHaveBeenCalled()
    unmount()
    container.remove()
  })

  it('includes the configured high-priority desktop image, responsive source and subtitle in initial HTML', () => {
    const { view } = fixture([slide])
    const detached = document.createElement('div')
    detached.innerHTML = renderToStaticMarkup(view)
    expect(detached.querySelector('h1')?.parentElement).toHaveTextContent(slide.subtitle!)
    const picture = detached.querySelector('picture')
    expect(picture?.querySelector('img')).toHaveAttribute('src', slide.desktopImage.url)
    expect(picture?.querySelector('img')).toHaveAttribute('fetchpriority', 'high')
    expect(picture?.querySelector('source')).toHaveAttribute('srcset', slide.mobileImage!.url)
    expect(detached.querySelector('h1')?.parentElement?.querySelector('a')).toHaveAttribute('href', slide.href)
  })
})
