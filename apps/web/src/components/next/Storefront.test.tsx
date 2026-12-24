import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHasBlog } from '../../lib/blog-nav-context'
import { Storefront } from './Storefront'

const next = vi.hoisted(() => ({ pathname: '/', search: '', router: { push: vi.fn(), replace: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => next.router, usePathname: () => next.pathname, useSearchParams: () => new URLSearchParams(next.search) }))
// The actual router bridge and blog context must remain in the shared entry.
// Providers/telemetry are independently tested and must not perform IO here.
vi.mock('../feedback/Toast', () => ({ ToastProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../state/AuthProvider', () => ({ AuthProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../state/CatalogProvider', () => ({ CatalogProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../../state/CartProvider', () => ({ CartProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('../layout/AppLayout', () => ({ AppLayout: ({ children, serverMetadata }: { children: ReactNode; serverMetadata: boolean }) => <main data-server-metadata={serverMetadata}>{children}</main> }))
vi.mock('./NavigationScrollReset', () => ({ NavigationScrollReset: () => null }))
vi.mock('../shop/ShopTelemetry', () => ({ ShopTelemetry: () => null }))
vi.mock('../shop/WishlistSync', () => ({ WishlistSync: () => null }))

function CustomerEntry() {
  const location = useLocation()
  const navigate = useNavigate()
  const hasBlog = useHasBlog()
  return <>
    <p>{location.pathname}{location.search}</p>
    {hasBlog && <Link to="/blog">مقالات</Link>}
    <Link to={{ pathname: '/products/hinge', search: '?variant=v2' }} preventScrollReset>مشاهده کالا</Link>
    <button onClick={() => navigate('/', { state: { scrollToCategories: true } })}>دسته‌بندی‌ها</button>
    <button onClick={() => navigate('/catalog?q=hinge', { replace: true, preventScrollReset: true })}>جایگزینی جستجو</button>
    <button onClick={() => navigate(-1)}>بازگشت</button>
  </>
}

describe('shared Next storefront navigation boundary', () => {
  beforeEach(() => { next.pathname = '/'; next.search = '' })
  it('preserves actual Next route/path state, server layout and optional blog navigation across renders', () => {
    const view = render(<Storefront><CustomerEntry /></Storefront>)
    expect(screen.getByText('/')).toBeVisible()
    expect(screen.getByRole('main')).toHaveAttribute('data-server-metadata', 'true')
    expect(screen.queryByRole('link', { name: 'مقالات' })).not.toBeInTheDocument()
    next.pathname = '/products/hinge'; next.search = 'variant=v2'
    view.rerender(<Storefront hasBlog><CustomerEntry /></Storefront>)
    expect(screen.getByText('/products/hinge?variant=v2')).toBeVisible()
    expect(screen.getByRole('link', { name: 'مقالات' })).toHaveAttribute('href', '/blog')
  })
  it('delegates product links, category scroll intent, replace and browser history to Next correctly', () => {
    render(<Storefront><CustomerEntry /></Storefront>)
    const product = screen.getByRole('link', { name: 'مشاهده کالا' })
    expect(product).toHaveAttribute('href', '/products/hinge?variant=v2')
    fireEvent.click(product)
    expect(next.router.push).toHaveBeenCalledWith('/products/hinge?variant=v2', { scroll: false })
    fireEvent.click(screen.getByRole('button', { name: 'دسته‌بندی‌ها' }))
    expect(next.router.push).toHaveBeenCalledWith('/#categories', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'جایگزینی جستجو' }))
    expect(next.router.replace).toHaveBeenCalledWith('/catalog?q=hinge', { scroll: false })
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => {})
    fireEvent.click(screen.getByRole('button', { name: 'بازگشت' }))
    expect(go).toHaveBeenCalledWith(-1)
  })
})
