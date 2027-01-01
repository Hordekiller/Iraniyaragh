import type { CommerceEstimateInput, Money } from '@iranyaragh/contracts'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/feedback/Toast'
import { MemorySessionStore } from '../lib/auth/session-store'
import { productVariantGroup } from '../lib/product-json-ld'
import { CatalogFixtureClient } from '../services/catalog/fixtures'
import { fixtureAllProducts } from '../services/catalog/fixture-data'
import type { CatalogApi, CatalogProduct } from '../services/catalog/types'
import { AuthProvider } from '../state/AuthProvider'
import { CartProvider } from '../state/CartProvider'
import { CatalogProvider } from '../state/CatalogProvider'
import {
  CART,
  commerceStub,
  signedInStore,
  testAuthProps,
} from '../test/commerce'
import { ProductPage } from './ProductPage'

function renderPage(store = signedInStore(), commerce = commerceStub()) {
  return render(
    <MemoryRouter initialEntries={['/products/ronix-2210-hammer-drill']}>
      <Routes>
        <Route
          path="/products/:slug"
          element={
            <ToastProvider>
              <AuthProvider {...testAuthProps(store)}>
                <CatalogProvider api={new CatalogFixtureClient({ delayMs: 0 })}>
                  <CartProvider api={commerce}>
                    <ProductPage />
                  </CartProvider>
                </CatalogProvider>
              </AuthProvider>
            </ToastProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

function PageHistoryControls() {
  const navigate = useNavigate()
  const { search } = useLocation()
  return <>
    <output data-testid="product-variant-query">{search}</output>
    <button type="button" onClick={() => void navigate(-1)}>آزمون بازگشت مرورگر</button>
    <button type="button" onClick={() => void navigate(1)}>آزمون جلو مرورگر</button>
  </>
}

function renderPageWithProduct(product: CatalogProduct, query = '', serverStructuredData = false) {
  const stub: CatalogApi = {
    getProductBySlug: vi.fn(async () => product),
    listCategories: vi.fn(async () => []),
    getHomepageCollections: vi.fn(async () => ({ version: 0, sections: [], updatedAt: null })),
    listProducts: vi.fn(async () => ({
      items: [],
      meta: { page: 1, perPage: 24, total: 0, pages: 0 },
    })),
  }
  return render(
    <MemoryRouter initialEntries={[`/products/ronix-2210-hammer-drill${query}`]}>
      <Routes>
        <Route
          path="/products/:slug"
          element={
            <ToastProvider>
              <AuthProvider {...testAuthProps(signedInStore())}>
                <CatalogProvider api={stub}>
                  <CartProvider api={commerceStub()}>
                    {serverStructuredData && <PageHistoryControls />}
                    <ProductPage initialProduct={product} serverStructuredData={serverStructuredData} />
                  </CartProvider>
                </CatalogProvider>
              </AuthProvider>
            </ToastProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

function drillWithDescription(
  description: string | null,
): CatalogProduct {
  return {
    ...fixtureAllProducts.find(
      (product) => product.slug === 'ronix-2210-hammer-drill',
    )!,
    description,
    media: [
      {
        id: 'media-1',
        kind: 'IMAGE' as const,
        position: 0,
        role: 'PRIMARY' as const,
        alt: 'دریل',
        caption: null,
        width: 1200,
        height: 900,
        sources: [
          { url: '/images/hero1.jpg', width: 1200, height: 900, type: 'image/jpeg' },
        ],
      },
    ],
  }
}

describe('ProductPage commerce', () => {
  it('adds the selected sellable variant, never the product id', async () => {
    const addLine = vi.fn(async () => await commerceStub().getCart('customer'))
    const api = commerceStub({ addLine })
    renderPage(signedInStore(), api)
    fireEvent.click(
      await screen.findByRole('button', { name: 'افزودن به سبد خرید' }),
    )
    await waitFor(() =>
      expect(addLine).toHaveBeenCalledWith(
        'customer',
        'variant-p-101',
        1,
        expect.stringMatching(/^cart-/),
      ),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'به سبد خرید افزوده شد',
    )
  })
  it('adds a directly typed quantity with a single request', async () => {
    const addLine = vi.fn(async () => await commerceStub().getCart('customer'))
    renderPage(signedInStore(), commerceStub({ addLine }))
    await screen.findByRole('button', { name: 'افزودن به سبد خرید' })
    const input = screen.getByRole('textbox', { name: 'تعداد محصول' })
    input.focus()
    fireEvent.change(input, { target: { value: '۱۰۰' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toHaveValue('۱۰۰'))
    fireEvent.click(screen.getByRole('button', { name: 'افزودن به سبد خرید' }))
    await waitFor(() => expect(addLine).toHaveBeenCalledOnce())
    expect(addLine).toHaveBeenCalledWith('customer', 'variant-p-101', 100, expect.stringMatching(/^cart-/))
  })
  it('re-quotes a typed tier quantity in the unchanged purchase dock', async () => {
    const money = (amount: string): Money => ({ amount, currency: 'IRR' })
    const point = { quantity: 230, unitPrice: money('92000'), lineTotal: money('21160000'),
      tierSaving: money('1840000'), tradeSaving: money('0'), trade: false }
    const getCommerceEstimate = vi.fn(async (input: CommerceEstimateInput) => {
      const row = 'lines' in input.basket ? input.basket.lines[0] : undefined
      if (!row) throw new Error('Expected selected product line')
      return { lines: [{ ...row, publicUnitPrice: money('100000'),
        current: row.quantity === point.quantity ? point : null, tiers: [point] }],
        shipping: null, promotion: { couponCode: null, couponError: null, applied: [], itemDiscount: money('0'), payable: money('0') } }
    })
    renderPage(signedInStore(), commerceStub({ getCommerceEstimate }))
    expect(await screen.findByRole('heading', { name: 'تخفیف پلکانی' })).toBeVisible()
    const dock = within(screen.getByRole('region', { name: 'قیمت و خرید محصول' }))
    const input = dock.getByRole('textbox', { name: 'تعداد محصول' })
    input.focus()
    fireEvent.change(input, { target: { value: '۲۳۰' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(await dock.findByText('جمع ۲۳۰ عدد: ۲٬۱۱۶٬۰۰۰ تومان')).toBeVisible()
    expect(getCommerceEstimate).toHaveBeenLastCalledWith({ basket: { lines: [{ variantId: 'variant-p-101', quantity: 230 }] } }, 'customer')
    expect(dock.getByText('۹٬۲۰۰ تومان')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'منوی سایت' }))
    expect(screen.getByRole('navigation', { name: 'ناوبری پایین' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'قیمت و خرید' }))
    expect(dock.getByText('۹٬۲۰۰ تومان')).toBeVisible()
  })

  it('does not carry a typed quantity over to another variant', async () => {
    const base = fixtureAllProducts.find((item) => item.slug === 'ronix-2210-hammer-drill')!
    const first = base.variants[0]
    const second = { ...first, id: 'variant-second', sku: 'SKU-SECOND', title: 'نوع دوم' }
    renderPageWithProduct({ ...base, variants: [first, second] })
    const input = await screen.findByRole('textbox', { name: 'تعداد محصول' })
    input.focus()
    fireEvent.change(input, { target: { value: '40' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toHaveValue('۴۰'))
    fireEvent.click(screen.getByRole('button', { name: /نوع دوم/ }))
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'تعداد محصول' })).toHaveValue('۱'),
    )
  })
  it('warns on the product page when the added quantity exceeds the stock', async () => {
    let cart: typeof CART = { ...CART, lines: [] }
    const overStock = (quantity: number) => ({
      ...CART,
      lines: [{ ...CART.lines[0], variantId: 'variant-p-101', quantity, available: 40 }],
    })
    const api = commerceStub({
      getCart: vi.fn(async () => cart),
      mergeGuestCart: vi.fn(async () => ({ cart, warnings: [] })),
      addLine: vi.fn(async (_o: 'guest' | 'customer', _id: string, quantity: number) => (cart = overStock(quantity))),
    })
    renderPage(signedInStore(), api)
    await screen.findByRole('button', { name: 'افزودن به سبد خرید' })
    const input = screen.getByRole('textbox', { name: 'تعداد محصول' })
    input.focus()
    fireEvent.change(input, { target: { value: '100' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'افزودن به سبد خرید' }))
    expect(
      await screen.findByText('فقط ۴۰ عدد از این کالا قابل سفارش است؛ تعداد را کاهش دهید.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'افزایش تعداد' })).toBeDisabled()
  })
  it('adds to the real Guest Cart without forcing early authentication', async () => {
    const api = commerceStub()
    renderPage(new MemorySessionStore(), api)
    fireEvent.click(
      await screen.findByRole('button', { name: 'افزودن به سبد خرید' }),
    )
    await waitFor(() =>
      expect(api.addLine).toHaveBeenCalledWith(
        'guest',
        'variant-p-101',
        1,
        expect.stringMatching(/^cart-/),
      ),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'به سبد خرید افزوده شد',
    )
  })
  it('does not claim success while the server Cart is still initializing', async () => {
    const api = commerceStub({
      getCart: vi.fn(() => new Promise<typeof CART>(() => undefined)),
    })
    renderPage(new MemorySessionStore(), api)

    expect(
      await screen.findByRole('button', { name: 'در حال آماده‌سازی سبد…' }),
    ).toBeDisabled()
    expect(screen.queryByText('به سبد خرید افزوده شد')).not.toBeInTheDocument()
    expect(api.addLine).not.toHaveBeenCalled()
  })
  it('describes shipping honestly', async () => {
    renderPage()
    expect(
      await screen.findByText('هزینه ارسال پس از ثبت آدرس محاسبه می‌شود'),
    ).toBeInTheDocument()
  })
})

describe('ProductPage structured offer parity', () => {
  it('publishes a real offer for the selected variant even without gallery media', async () => {
    const base = drillWithDescription(null)
    const product: CatalogProduct = { ...base, media: [], variants: [
      { ...base.variants[0], id: 'seo-unavailable', sku: 'TEST-UNAVAILABLE', title: 'ناموجود آزمایشی', stockStatus: 'OUT_OF_STOCK', price: { amount: '100', currency: 'IRR' } },
      { ...base.variants[0], id: 'seo-default', sku: 'TEST-DEFAULT', title: 'انتخاب پیش‌فرض آزمایشی', stockStatus: 'IN_STOCK', price: { amount: '150000', currency: 'IRR' } },
      { ...base.variants[0], id: 'seo-other', sku: 'TEST-OTHER', title: 'انتخاب دوم آزمایشی', stockStatus: 'LOW_STOCK', price: { amount: '250000', currency: 'IRR' } },
    ] }
    const { container } = renderPageWithProduct(product)
    await screen.findByRole('button', { name: 'انتخاب پیش‌فرض آزمایشی' })
    const schema = () => JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!)[0]
    expect(schema()).toMatchObject({ '@type': 'Product', sku: 'TEST-DEFAULT', offers: { price: '150000', availability: 'https://schema.org/InStock' } })
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب دوم آزمایشی' }))
    expect(schema()).toMatchObject({ sku: 'TEST-OTHER', offers: { price: '250000', url: expect.stringMatching(/\?variant=seo-other$/u) } })
    expect(schema()).not.toHaveProperty('aggregateRating')
  })
})

describe('Product mobile purchase/menu selection', () => {
  it('defaults to price and keeps the same purchase controls while changing panels', async () => {
    renderPageWithProduct(drillWithDescription('<p>راهنما</p>'))
    const price = await screen.findByRole('button', { name: 'قیمت و خرید' })
    const menu = screen.getByRole('button', { name: 'منوی سایت' })
    expect(price).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('navigation', { name: 'ناوبری پایین' })).not.toBeInTheDocument()
    const purchase = screen.getByRole('region', { name: 'قیمت و خرید محصول' })
    const add = screen.getByRole('button', { name: 'افزودن به سبد خرید' })
    fireEvent.click(menu)
    expect(menu).toHaveAttribute('aria-pressed', 'true')
    expect(price).toHaveAttribute('aria-pressed', 'false')
    expect(purchase).toHaveAttribute('data-active', 'false')
    expect(screen.getAllByRole('navigation', { name: 'ناوبری پایین' })).toHaveLength(1)
    fireEvent.click(price)
    expect(price).toHaveAttribute('aria-pressed', 'true')
    expect(purchase).toHaveAttribute('data-active', 'true')
    expect(screen.getByRole('button', { name: 'افزودن به سبد خرید' })).toBe(add)
  })
})

describe('ProductPage rich description', () => {
  it('keeps the purchase controls ahead of the long description', async () => {
    renderPageWithProduct(drillWithDescription('<p>راهنمای بلند محصول</p>'))
    const purchase = await screen.findByRole('region', { name: 'قیمت و خرید محصول' })
    const description = screen.getByRole('region', { name: 'توضیحات و راهنمای محصول' })
    expect(purchase.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(purchase).toHaveTextContent('قیمت هر عدد')
  })

  it('shows every product image in the gallery even when all are used in the description', async () => {
    const product = drillWithDescription('<p>راهنما</p><img data-media-id="media-1" src="/images/hero1.jpg" alt="تصویر اصلی مقاله"><img data-media-id="article-image" src="/article.webp" alt="تصویر راهنما"><img data-media-id="gallery-image" src="/gallery.webp" alt="تصویر دوم راهنما">')
    const primary = product.media[0]
    if (primary.kind !== 'IMAGE') throw new Error('Expected the primary image fixture')
    product.media.push({ ...primary, id: 'article-image', kind: 'IMAGE', role: 'GALLERY', position: 1, alt: 'تصویر گالری اول', sources: [{ ...primary.sources[0], url: '/article.webp' }] })
    product.media.push({ ...primary, id: 'gallery-image', kind: 'IMAGE', role: 'GALLERY', position: 2, alt: 'تصویر گالری دوم', sources: [{ ...primary.sources[0], url: '/gallery.webp' }] })
    renderPageWithProduct(product)
    await screen.findByRole('heading', { name: 'توضیحات و راهنمای محصول' })
    expect(screen.getAllByRole('button', { name: /^عکس / })).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'عکس ۲' }))
    expect(screen.getByRole('img', { name: 'تصویر گالری اول' })).toHaveAttribute('src', '/article.webp')
    fireEvent.click(screen.getByRole('button', { name: 'عکس ۳' }))
    expect(screen.getByRole('img', { name: 'تصویر گالری دوم' })).toHaveAttribute('src', '/gallery.webp')
    expect(screen.getByRole('img', { name: 'تصویر راهنما' })).toHaveAttribute('src', '/article.webp')
    expect(screen.getByRole('img', { name: 'تصویر دوم راهنما' })).toHaveAttribute('src', '/gallery.webp')
  })

  it('keeps a single-image product without gallery navigation', async () => {
    renderPageWithProduct(drillWithDescription('<p>راهنما</p><img data-media-id="media-1" src="/images/hero1.jpg" alt="تصویر اصلی مقاله">'))
    await screen.findByRole('heading', { name: 'توضیحات و راهنمای محصول' })
    expect(screen.getByRole('img', { name: 'دریل' })).toHaveAttribute('src', '/images/hero1.jpg')
    expect(screen.queryByRole('button', { name: /^عکس / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'تصویر بعدی' })).not.toBeInTheDocument()
  })

  it('renders the sanitized description as markup, never escaped text', async () => {
    const { container } = renderPageWithProduct(
      drillWithDescription(
        '<h2>ویژگی‌های کلیدی</h2><p>موتور <strong>۱۸۰۰ وات</strong> و <a href="/p/accessories">لوازم جانبی</a></p>',
      ),
    )
    await waitFor(() =>
      expect(
        container.querySelector('[data-rich-text] h2'),
    ).toHaveTextContent(/ویژگی/),
    )
    expect(screen.getByRole('link', { name: 'لوازم جانبی' })).toHaveAttribute(
      'href',
      '/p/accessories',
    )
    expect(container.textContent).not.toContain('<h2>')
    expect(screen.getByText('۱۸۰۰ وات').tagName).toBe('STRONG')
  })

  it('stores a plain-text description in structured data, without markup', async () => {
    const { container } = renderPageWithProduct(
      drillWithDescription(
        '<h2>انتخاب هوشمند</h2><p>توضیح کوتاه و <strong>قابل اعتماد</strong>.</p>',
      ),
    )
    await screen.findByRole('heading', { name: 'انتخاب هوشمند' })
    const script = container.querySelector(
      'script[type="application/ld+json"]',
    )
    expect(script).not.toBeNull()
    const data = JSON.parse(script!.textContent ?? '[]') as Array<
      Record<string, unknown>
    >
    const productNode = data.find((node) => node['@type'] === 'Product')
    expect(productNode).toBeDefined()
    expect(productNode!.description).toBe(
      'انتخاب هوشمند توضیح کوتاه و قابل اعتماد.',
    )
    expect(String(productNode!.description)).not.toContain('<')
  })

  it('omits the structured-data description when the product has none', async () => {
    const { container } = renderPageWithProduct(drillWithDescription(null))
    await screen.findByRole('heading', { name: 'دریل چکشی ۱۳ میلی‌متر رونیکس ۲۲۱۰' })
    const scripts = container.querySelectorAll(
      'script[type="application/ld+json"]',
    )
    const data = [...scripts].flatMap((script) =>
      JSON.parse(script.textContent ?? '[]') as Array<Record<string, unknown>>,
    )
    const productNode = data.find((node) => node['@type'] === 'Product')
    expect(productNode?.description).toBeUndefined()
  })
})


describe('variant URLs', () => {
  it.each([0, 1])('opens the exact legacy size SKU, price and availability from grouped offer URL %i', async (index) => {
    const base = fixtureAllProducts.find(item => item.slug === 'ronix-2210-hammer-drill')!
    const sizeChoice = (length: number, label: string, stockStatus: CatalogProduct['variants'][number]['stockStatus'], amount: string) => ({
      ...base.variants[0], id: `legacy-rail-${length}`, sku: `LEGACY-RAIL-${length}`, title: label,
      previousPrice: null, stockStatus, price: { amount, currency: 'IRR' as const },
      attributes: [{ attributeCode: 'size', attributeName: 'سایز/طول', optionCode: `rail-${length}-cm`, optionLabel: label, isVariantAxis: false }],
    })
    const variants = [
      sizeChoice(20, '۲۰ سانتی‌متر', 'IN_STOCK', '150000'),
      sizeChoice(60, '۶۰ سانتی‌متر', 'OUT_OF_STOCK', '250000'),
    ]
    const product = { ...base, variants }
    const group = productVariantGroup(product, `https://shop.example/products/${base.slug}`, 'راهنمای انتخاب طول')
    const choice = variants[index]
    const offer = group?.hasVariant[index]
    expect(offer).toMatchObject({ sku: choice.sku, offers: { price: choice.price.amount } })
    renderPageWithProduct(product, new URL(offer!.url).search, true)
    expect(await screen.findByText(choice.sku)).toBeVisible()
    expect(screen.getByRole('button', { name: choice.title })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: variants[1-index].title })).toHaveAttribute('aria-pressed', 'false')
    const dock = within(screen.getByRole('region', { name: 'قیمت و خرید محصول' }))
    expect(dock.getByText(index === 0 ? '۱۵٬۰۰۰ تومان' : '۲۵٬۰۰۰ تومان')).toBeVisible()
    if (index === 0) expect(await dock.findByRole('button', { name: 'افزودن به سبد خرید' })).toBeEnabled()
    else expect(await dock.findByRole('button', { name: /^ناموجود$/ })).toBeDisabled()
  })

  it('selects by the committed URL across Back and Forward without replacing the purchase dock or gallery', async () => {
    const base = drillWithDescription(null)
    const first = { ...base.variants[0], id: 'first', sku: 'TEST-FIRST', title: 'مدل اول آزمایشی' }
    const second = { ...first, id: 'second', sku: 'TEST-SECOND', title: 'مدل دوم آزمایشی',
      stockStatus: 'OUT_OF_STOCK' as const, price: { amount: '220000', currency: 'IRR' as const } }
    renderPageWithProduct({ ...base, variants: [first, second] }, '?variant=first', true)
    const dock = screen.getByRole('region', { name: 'کنترل‌های خرید و ناوبری محصول' })
    const gallery = screen.getByRole('img', { name: /^دریل$/ })
    expect(await screen.findByText('TEST-FIRST')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: second.title }))
    expect(await screen.findByText('TEST-SECOND')).toBeVisible()
    expect(screen.getByTestId('product-variant-query')).toHaveTextContent('?variant=second')
    expect(screen.getByRole('button', { name: second.title })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^ناموجود$/ })).toBeDisabled()
    expect(screen.getByRole('region', { name: 'کنترل‌های خرید و ناوبری محصول' })).toBe(dock)
    expect(screen.getByRole('img', { name: /^دریل$/ })).toBe(gallery)
    fireEvent.click(screen.getByRole('button', { name: 'آزمون بازگشت مرورگر' }))
    expect(await screen.findByText('TEST-FIRST')).toBeVisible()
    expect(screen.getByTestId('product-variant-query')).toHaveTextContent('?variant=first')
    fireEvent.click(screen.getByRole('button', { name: 'آزمون جلو مرورگر' }))
    expect(await screen.findByText('TEST-SECOND')).toBeVisible()
    expect(screen.getByTestId('product-variant-query')).toHaveTextContent('?variant=second')
  })

  it('shows the SKU, stock and verified discount of the selected variant only', async () => {
    const base = fixtureAllProducts.find(item => item.slug === 'ronix-2210-hammer-drill')!
    const original = { ...base.variants[0], sku: 'SKU-VERIFIED', title: 'مدل با تخفیف' }
    const other = { ...original, id: 'other-sku', sku: 'SKU-OTHER', title: 'مدل بدون تخفیف', previousPrice: null, stockStatus: 'OUT_OF_STOCK' as const }
    renderPageWithProduct({ ...base, variants: [original, other] })
    expect(await screen.findByText('SKU-VERIFIED')).toBeVisible()
    expect(screen.getByText(/٪.+ تخفیف/u)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'مدل بدون تخفیف' }))
    expect(screen.getByText('SKU-OTHER')).toBeVisible()
    expect(screen.getAllByText('ناموجود').length).toBeGreaterThan(0)
    expect(screen.queryByText(/٪.+ تخفیف/u)).not.toBeInTheDocument()
  })

  it('preselects the requested SKU including unavailable variants without enabling purchase', async () => {
    const base = fixtureAllProducts.find(item => item.slug === 'ronix-2210-hammer-drill')!
    const variants = [
      { ...base.variants[0], id: 'available', sku: 'AVAILABLE', title: 'انتخاب موجود', stockStatus: 'IN_STOCK' as const },
      { ...base.variants[0], id: 'unavailable', sku: 'UNAVAILABLE', title: 'انتخاب ناموجود', stockStatus: 'OUT_OF_STOCK' as const },
    ]
    renderPageWithProduct({ ...base, variants }, '?variant=unavailable')
    expect(await screen.findByRole('button', { name: 'انتخاب ناموجود' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'انتخاب موجود' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: /^افزودن به سبد خرید$/ })).not.toBeInTheDocument()
  })
})


it('links a product brand using its stored slug rather than the display name', async () => {
  renderPageWithProduct({ ...fixtureAllProducts[0], brand: 'نام برند', brandSlug: 'stored-brand-slug' })
  expect(await screen.findByRole('link', { name: 'نام برند' })).toHaveAttribute('href', '/brands/stored-brand-slug')
})
