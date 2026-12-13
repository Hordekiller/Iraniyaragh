import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { CatalogProvider } from '../../state/CatalogProvider'
import { CatalogFixtureClient } from '../../services/catalog/fixtures'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { CatalogProduct } from '../../services/catalog/types'
import { ProductCard } from './ProductCard'
import { CartContext, useCart } from '../../state/cart-context'
import { ToastContext, useToast } from '../feedback/toast-context'

vi.mock('../../state/cart-context', async importOriginal => ({ ...(await importOriginal<typeof import('../../state/cart-context')>()), useCart: vi.fn() }))
vi.mock('../feedback/toast-context', async importOriginal => ({ ...(await importOriginal<typeof import('../feedback/toast-context')>()), useToast: vi.fn() }))

function LocationProbe() {
  const { pathname } = useLocation()
  return <span data-testid="path">{pathname}</span>
}

const product: CatalogProduct = {
  id: 'p-1', slug: 'no-price', name: 'کالای بدون قیمت', brand: null,
  category: null, image: '/images/tool1.jpg', media: [], variants: [],
  description: null, price: { amount: '0', currency: 'IRR' },
  priceAvailable: false, oldPrice: null, rating: null, reviews: 0,
  stockStatus: 'UNKNOWN', badge: null,
}

describe('ProductCard', () => {
  it('shows shipping terms on purchasable cards without replacing the item badge', async () => {
    const getPublicPromotions = vi.fn(async () => [
      { id: 'item', kind: 'PERCENTAGE', name: 'جشنواره کالا', scope: { all: true, exceptProductIds: [] } },
      { id: 'shipping', kind: 'FREE_SHIPPING', shippingNotice: { cities: ['تهران', 'کرج'], minimumOrder: { amount: '200000001', currency: 'IRR' } } },
    ])
    const cart = { api: { getPublicPromotions } } as unknown as ReturnType<typeof useCart>
    const available = { ...product, stockStatus: 'IN_STOCK' as const }
    render(<CartContext.Provider value={cart}><MemoryRouter>
      <ProductCard product={available} /><ProductCard product={product} />
    </MemoryRouter></CartContext.Provider>)
    const [active, unavailable] = screen.getAllByRole('article')
    expect(await within(active).findByText('ارسال رایگان به تهران و کرج')).toBeVisible()
    expect(within(active).getByText('خرید بالای ۲۰ میلیون تومان')).toBeVisible()
    expect(within(active).getByText('جشنواره کالا')).toBeVisible()
    expect(within(unavailable).queryByText(/ارسال رایگان/)).not.toBeInTheDocument()
    expect(getPublicPromotions).toHaveBeenCalledOnce()
  })

  it('does not present an omitted API price as a free product', () => {
    render(<MemoryRouter><ProductCard product={product} /></MemoryRouter>)
    expect(screen.getAllByText('قیمت در دسترس نیست').length).toBeGreaterThan(0)
    expect(screen.queryByText('۰ تومان')).not.toBeInTheDocument()
  })

  it('does not round a valid nonzero integer IRR price down to free', () => {
    const pricedProduct: CatalogProduct = { ...product, priceAvailable: true, price: { amount: '5', currency: 'IRR' } }
    render(<MemoryRouter><ProductCard product={pricedProduct} /></MemoryRouter>)
    expect(screen.getAllByText('۰٫۵ تومان').length).toBeGreaterThan(0)
    expect(screen.queryByText('۰ تومان')).not.toBeInTheDocument()
  })

  it('marks a minimum price only when active variants actually differ in price', () => {
    const pricedProduct: CatalogProduct = { ...product, priceAvailable: true, isStartingPrice: true, price: { amount: '1000', currency: 'IRR' } }
    const { rerender } = render(<MemoryRouter><ProductCard product={pricedProduct} /></MemoryRouter>)
    expect(screen.getAllByText(/^از /u).length).toBeGreaterThan(0)
    rerender(<MemoryRouter><ProductCard product={{ ...pricedProduct, isStartingPrice: false }} /></MemoryRouter>)
    expect(screen.queryByText(/^از /u)).not.toBeInTheDocument()
  })

  it('uses separate product links and no purchase action when the list has no variants', () => {
    render(<MemoryRouter><ProductCard product={product} /></MemoryRouter>)
    const card = screen.getByRole('article')
    expect(within(card).getByRole('link', { name: product.name })).toHaveAttribute('href', '/products/no-price')
    expect(within(card).getByRole('link', { name: 'مشاهده محصول' })).toHaveAttribute('href', '/products/no-price')
    expect(within(card).queryByRole('link', { name: 'خرید سریع' })).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'افزودن به سبد' })).not.toBeInTheDocument()
    expect(within(card).queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('adds a known sellable variant and only then opens the cart for quick purchase', async () => {
    const add = vi.fn(async () => true)
    const show = vi.fn()
    vi.mocked(useCart).mockReturnValue({ state: { phase: 'ready', pendingVariantIds: [] }, add } as unknown as ReturnType<typeof useCart>)
    vi.mocked(useToast).mockReturnValue({ show })
    const withVariant: CatalogProduct = { ...product, priceAvailable: true, stockStatus: 'IN_STOCK', variants: [{ id: 'variant-1', sku: 'sku-1', title: null, price: { amount: '1000', currency: 'IRR' }, attributes: [], stockStatus: 'IN_STOCK' }] }
    render(<MemoryRouter><ProductCard product={withVariant} /><LocationProbe /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'خرید سریع' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('variant-1', 1))
    await waitFor(() => expect(screen.getByTestId('path')).toHaveTextContent('/cart'))
    expect(show).toHaveBeenCalledWith('به سبد خرید افزوده شد')
  })

  it('renders the shop price strip and store link without quick purchase controls', () => {
    render(<MemoryRouter><ProductCard product={product} variant="shop" /></MemoryRouter>)
    expect(screen.getByRole('link', { name: `مشاهده ${product.name}` })).toHaveAttribute('href', '/products/no-price')
    expect(screen.queryByRole('link', { name: 'خرید سریع' })).not.toBeInTheDocument()
  })
  it('loads an eligible markup-only card on demand and adds a single confirmed SKU', async () => {
    const add = vi.fn(async () => true)
    const cart = { state: { phase: 'ready', pendingVariantIds: [] }, add } as unknown as ReturnType<typeof useCart>
    const toast = { show: vi.fn() }
    vi.mocked(useCart).mockReturnValue(cart)
    vi.mocked(useToast).mockReturnValue(toast)
    const summary = { ...product, priceAvailable: true, stockStatus: 'IN_STOCK' as const }
    const api = new CatalogFixtureClient({ delayMs: 0 })
    const details = vi.spyOn(api, 'getProductBySlug').mockResolvedValue({
      ...summary, variants: [{ id: 'single', title: null, sku: 'SKU', attributes: [], stockStatus: 'IN_STOCK', price: { amount: '1000', currency: 'IRR' } }],
    })
    render(<CatalogProvider api={api}><CartContext.Provider value={cart}><ToastContext.Provider value={toast}>
      <MemoryRouter><ProductCard product={summary} variant="shop" /></MemoryRouter>
    </ToastContext.Provider></CartContext.Provider></CatalogProvider>)
    expect(details).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: `خرید سریع ${product.name}` }))
    await waitFor(() => expect(add).toHaveBeenCalledExactlyOnceWith('single', 1))
    expect(details).toHaveBeenCalledExactlyOnceWith(product.slug)
  })

  it('adds one from the homepage without navigating, and explains quantity after success only', async () => {
    const add = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const cart = { state: { phase: 'ready', pendingVariantIds: [] }, add } as unknown as ReturnType<typeof useCart>
    const toast = { show: vi.fn() }
    const summary = { ...product, name: 'لولا', priceAvailable: true, stockStatus: 'IN_STOCK' as const }
    const api = new CatalogFixtureClient({ delayMs: 0 })
    vi.spyOn(api, 'getProductBySlug').mockResolvedValue({
      ...summary, variants: [{ id: 'single', title: null, sku: 'SKU', price: { amount: '1000', currency: 'IRR' }, stockStatus: 'IN_STOCK', attributes: [] }],
    })
    render(<CatalogProvider api={api}><CartContext.Provider value={cart}><ToastContext.Provider value={toast}>
      <MemoryRouter><ProductCard product={summary} homeQuickAdd /><LocationProbe /></MemoryRouter>
    </ToastContext.Provider></CartContext.Provider></CatalogProvider>)
    const button = screen.getByRole('button', { name: 'افزودن به سبد خرید: لولا' })
    expect(screen.getByRole('link', { name: 'دیدن محصول: لولا' })).toHaveAttribute('href', '/products/no-price')
    fireEvent.click(button)
    await waitFor(() => expect(add).toHaveBeenCalledOnce())
    await waitFor(() => expect(button).toBeEnabled())
    expect(toast.show).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(toast.show).toHaveBeenCalledWith('به سبد خرید اضافه شد. می‌تونی تعداد رو داخل سبد خرید تغییر بدی.'))
    expect(add.mock.calls).toEqual([['single', 1], ['single', 1]])
    expect(screen.getByTestId('path')).toHaveTextContent(/^\/$/)
  })

  it('does not render a homepage add button for unavailable items', () => {
    const availablePrice = { ...product, priceAvailable: true, stockStatus: 'OUT_OF_STOCK' as const }
    render(<MemoryRouter><ProductCard product={availablePrice} homeQuickAdd /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: /افزودن به سبد/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: `دیدن محصول: ${product.name}` })).toBeVisible()
  })

  it.each([false, true])('requires explicit variant selection before adding (homepage %s)', async (home) => {
    const add = vi.fn(async () => true)
    const cart = { state: { phase: 'ready', pendingVariantIds: [] }, add } as unknown as ReturnType<typeof useCart>
    const toast = { show: vi.fn() }
    vi.mocked(useCart).mockReturnValue(cart)
    vi.mocked(useToast).mockReturnValue(toast)
    const descriptor = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
    try {
      const summary = { ...product, priceAvailable: true, stockStatus: 'IN_STOCK' as const }
      const api = new CatalogFixtureClient({ delayMs: 0 })
      vi.spyOn(api, 'getProductBySlug').mockResolvedValue({
        ...summary, variants: [
          { id: 'first', title: 'مدل یک', sku: 'FIRST', attributes: [], stockStatus: 'OUT_OF_STOCK', price: { amount: '1000', currency: 'IRR' } },
          { id: 'second', title: 'مدل دو', sku: 'SECOND', attributes: [], stockStatus: 'IN_STOCK', price: { amount: '2000', currency: 'IRR' } },
        ],
      })
      render(<CatalogProvider api={api}><CartContext.Provider value={cart}><ToastContext.Provider value={toast}>
      <MemoryRouter><ProductCard product={summary} variant={home ? 'default' : 'shop'} homeQuickAdd={home} /></MemoryRouter>
    </ToastContext.Provider></CartContext.Provider></CatalogProvider>)
      fireEvent.click(screen.getByRole('button', { name: home ? `افزودن به سبد خرید: ${product.name}` : `خرید سریع ${product.name}` }))
      const dialog = within(await screen.findByRole('dialog'))
      expect(dialog.getByRole('option', { name: 'مدل یک' })).toBeDisabled()
      expect(dialog.getByRole('button', { name: 'افزودن به سبد' })).toBeDisabled()
      fireEvent.change(dialog.getByRole('combobox'), { target: { value: 'second' } })
      expect(dialog.getByText('۲۰۰ تومان')).toBeVisible()
      expect(dialog.getByRole('button', { name: 'افزودن به سبد' })).toBeEnabled()
      expect(add).not.toHaveBeenCalled()
    } finally {
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', descriptor)
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    }
  })

})
