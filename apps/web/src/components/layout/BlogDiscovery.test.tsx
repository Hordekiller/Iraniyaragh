import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { BlogNavProvider } from '../../lib/blog-nav'
import { HomeBlogSection } from '../content/HomeBlogSection'
import { SiteHeader } from './SiteHeader'
import { TopBar } from './TopBar'
import { HeroSlider } from '../content/HeroSlider'
import { FooterSettingsContext } from '../../lib/footer-settings-context'
import { defaultStorefrontFooter, defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs'
import { SiteNavigationDrawer } from './SiteNavigationDrawer'

const { api } = vi.hoisted(() => ({ api: { listCategories: vi.fn(async () => []) } }))
vi.mock('../../state/catalog-context', () => ({ useCatalogApi: () => api }))
vi.mock('../../state/cart-context', () => ({ useCart: () => ({ state: { cart: { lines: [] } } }) }))
vi.mock('../notifications/NotificationBell', () => ({ NotificationBell: () => null }))
vi.mock('../auth/AccountMenu', () => ({ AccountMenu: () => null }))

const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const close = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false } })
})
afterAll(() => {
  if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  if (close) Object.defineProperty(HTMLDialogElement.prototype, 'close', close)
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

const header = <SiteHeader searchQuery="" onSearchChange={() => {}} showSearch={false} onToggleSearch={() => {}} onOpenLogin={() => {}} />

const samplePost = {
  slug: 'راهنمای-لولا', title: 'راهنمای انتخاب لولا', excerpt: 'نکات انتخاب لولای کابینت',
  cover: { url: '/large.webp', alt: 'لولا', width: 1200, height: 800 },
  cardCover: { url: '/card.webp', alt: 'لولا', width: 480, height: 320 },
  tags: [], publishedAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z', readingMinutes: 2,
}

describe('published blog discovery', () => {
  it.each([false, true])('uses the shared publication state in the header: %s', hasBlog => {
    render(<MemoryRouter initialEntries={['/blog/guide']}><BlogNavProvider hasBlog={hasBlog}>{header}</BlogNavProvider></MemoryRouter>)
    const link = screen.queryByRole('link', { name: 'مقالات و راهنماها' })
    if (hasBlog) {
      expect(link).toHaveAttribute('href', '/blog')
      expect(link).toHaveAttribute('aria-current', 'page')
    } else expect(link).not.toBeInTheDocument()
  })

  it.each([false, true])('uses the same publication state in the drawer: %s', async hasBlog => {
    const onClose = vi.fn()
    render(<MemoryRouter><BlogNavProvider hasBlog={hasBlog}><SiteNavigationDrawer onClose={onClose} /></BlogNavProvider></MemoryRouter>)
    await screen.findByText('هنوز دسته‌بندی منتشرشده‌ای وجود ندارد.')
    const link = screen.queryByRole('link', { name: /مقالات و راهنماها/ })
    if (hasBlog) {
      expect(link).toHaveAttribute('href', '/blog')
      fireEvent.click(link!)
      expect(onClose).toHaveBeenCalledTimes(1)
    } else expect(link).not.toBeInTheDocument()
  })

  it.each([0, 1, 3, 4])('renders up to three linked articles in initial HTML (%i supplied)', count => {
    const posts = Array.from({ length: count }, (_, index) => index === 0 ? samplePost : {
      ...samplePost, slug: `guide-${index}`, cover: null, cardCover: undefined,
    })
    const html = renderToStaticMarkup(<MemoryRouter><HomeBlogSection posts={posts} /></MemoryRouter>)
    expect(html.match(/<article/gu) ?? []).toHaveLength(Math.min(count, 3))
    if (count === 0) {
      expect(html).toBe('')
      return
    }
    expect(html).toContain('href="/blog"')
    expect(html).toContain(`href="/blog/${encodeURIComponent(samplePost.slug)}"`)
    expect(html).toContain('src="/card.webp"')
    expect(html).toContain('width="480"')
    expect(html).toContain('height="320"')
    expect(html).toContain('alt="لولا"')
    expect(html).toContain('loading="lazy"')
    expect(html).not.toContain('/large.webp')
  })
})

it('shares the public tagline with the header and empty hero fallback without a client fetch', () => {
  const identity = { ...defaultStorefrontIdentity(), footerTagline: 'عبارت آزمایشی فروشگاه' }
  render(<MemoryRouter><FooterSettingsContext.Provider value={{ ...defaultStorefrontFooter(), identity }}>
    {header}<TopBar /><HeroSlider banners={[]} />
  </FooterSettingsContext.Provider></MemoryRouter>)
  expect(screen.getAllByText(identity.footerTagline)).toHaveLength(3)
  expect(screen.queryByText(defaultStorefrontIdentity().footerTagline)).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: identity.footerTagline })).toBeVisible()
})
