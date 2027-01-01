'use client'
import { viewFunnelItem } from '../components/analytics/ecommerce'

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Truck,
  ShoppingBag,
  ShoppingCart,
  Heart,
} from 'lucide-react'
import { useCatalogApi } from '../state/catalog-context'
import { useCart } from '../state/cart-context'
import { useToast } from '../components/feedback/toast-context'
import { ProductAlertControls } from '../components/notifications/CommerceAlertControls'
import { verifiedDiscountPercent } from '../lib/discount'
import { formatToman, toPersianDigits } from '../lib/format'
import { CompareProductButton } from '../components/product/CompareProducts'
import { ROUTES } from '../lib/routes'
import { MediaGallery } from '../components/product/MediaGallery'
import { ProductQuantityPrice } from '../components/product/ProductQuantityPrice'
import { ProductProjectActions } from '../components/product/ProductProjectActions'
import { ProductPurchaseDock } from '../components/product/ProductPurchaseDock'
import { RichText } from '../components/product/RichText'
import { serializeJsonLd } from '../lib/json-ld'
import { richTextToPlainText } from '../lib/rich-text'
import { productStructuredData } from '../lib/product-json-ld'
import { defaultCatalogVariant, requestedCatalogVariant, variantUrl } from '../services/catalog/variants'
import type { CatalogProduct } from '../services/catalog/types'
import { commerceErrorMessage } from '../services/commerce/errors'
import { HelpHint } from '../components/help/HelpHint'
import { DeliveryEstimate, QuantityPricing } from '../components/commerce/CommerceEstimatePanel'
import { useCommerceEstimate } from '../components/commerce/useCommerceEstimate'
import { QuantityStepper } from '../components/cart/QuantityStepper'
import { RatingStars } from '../components/product/RatingStars'
import { ProductReviews } from '../components/product/ProductReviews'
import { MAX_CART_LINE_QUANTITY, type PublicReviewList } from '@iranyaragh/contracts'
import { recordRecentProduct } from '../lib/recent-products'
import { setWishlisted, subscribeWishlist, wishlistSlugs } from '../lib/wishlist'

const STOCK_LABEL: Record<CatalogProduct['stockStatus'], string> = {
  IN_STOCK: 'موجود در انبار',
  LOW_STOCK: 'فقط چند عدد باقی مانده',
  OUT_OF_STOCK: 'ناموجود',
  UNKNOWN: 'موجودی در حال بررسی',
}

export function ProductPage({ initialProduct, initialReviews = null, serverStructuredData = false }: { initialProduct?: CatalogProduct; initialReviews?: PublicReviewList | null; serverStructuredData?: boolean } = {}) {
  const api = useCatalogApi()
  const { state: cartState, add, setQuantity, quantityOf, isInCart } = useCart()
  const { show } = useToast()
  const navigate = useNavigate()
  const { search } = useLocation()
  const requestedVariantId = new URLSearchParams(search).get('variant') ?? undefined
  const { slug = '' } = useParams<{ slug: string }>()
  const wishlisted = useSyncExternalStore(subscribeWishlist, () => wishlistSlugs().includes(slug), () => false)

  const [fetchedProduct, setProduct] = useState<CatalogProduct | null>(null)
  // Query-only Next navigation can deliver a new server catalog snapshot for the same product.
  const product = initialProduct?.slug === slug ? initialProduct : fetchedProduct
  const [variantPending, startVariantChange] = useTransition()
  const [loading, setLoading] = useState(!initialProduct)
  const [notFound, setNotFound] = useState(false)
  const [selectedVariantId, setSelectedVariantId] = useState((requestedCatalogVariant(initialProduct?.variants ?? [], requestedVariantId) ?? defaultCatalogVariant(initialProduct?.variants ?? []))?.id ?? '')
  // Quantity chosen before the variant is in the cart; it belongs to one variant only.
  const [chosen, setChosen] = useState<{ variantId: string; quantity: number } | null>(null)

  useEffect(() => { if (product?.slug === slug) recordRecentProduct(product.slug) }, [product?.slug, slug])

  const [resolvedSlug, setResolvedSlug] = useState(slug)
  if (resolvedSlug !== slug) {
    setResolvedSlug(slug)
    setProduct(null)
    setLoading(true)
    setNotFound(false)
  }

  useEffect(() => {
    if (initialProduct?.slug === slug) return
    let cancelled = false
    api
      .getProductBySlug(slug)
      .then((p) => {
        if (cancelled) return
        setProduct(p)
        setSelectedVariantId((requestedCatalogVariant(p.variants, requestedVariantId) ?? defaultCatalogVariant(p.variants))?.id ?? '')
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setNotFound(true)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, slug, initialProduct, requestedVariantId])

  const variants = product?.variants ?? []
  // The committed URL owns the selection in production, including browser Back and Forward.
  const selectedVariant = serverStructuredData
    ? requestedCatalogVariant(variants, requestedVariantId) ?? defaultCatalogVariant(variants)
    : variants.find((variant) => variant.id === selectedVariantId) ?? variants[0] ?? null
  const inCart = selectedVariant ? isInCart(selectedVariant.id) : false
  const qty = selectedVariant ? quantityOf(selectedVariant.id) : 0
  const cartLine = selectedVariant
    ? cartState.cart.lines.find((line) => line.variantId === selectedVariant.id)
    : undefined
  const chosenQuantity =
    chosen && chosen.variantId === selectedVariant?.id ? chosen.quantity : 1
  const available =
    selectedVariant != null &&
    (selectedVariant.stockStatus === 'IN_STOCK' ||
      selectedVariant.stockStatus === 'LOW_STOCK')
  const selectedQuantity = inCart ? qty : chosenQuantity
  const estimate = useCommerceEstimate(!loading && available && selectedVariant ? {
    lines: [{ variantId: selectedVariant.id, quantity: selectedQuantity }],
  } : null)
  const commerceLine = estimate.value?.lines.find(line => line.variantId === selectedVariant?.id && line.quantity === selectedQuantity)

  const observedVariant = useRef<string | null>(null)
  useEffect(() => {
    const variantId = !loading && product?.slug === slug ? selectedVariant?.id : undefined
    if (!variantId) return
    const measure = () => {
      if (observedVariant.current !== variantId && viewFunnelItem(variantId)) observedVariant.current = variantId
    }
    let active = true
    queueMicrotask(() => { if (active) measure() })
    window.addEventListener('iraniyaragh:analytics-ready', measure)
    return () => {
      active = false
      window.removeEventListener('iraniyaragh:analytics-ready', measure)
    }
  }, [loading, product?.slug, selectedVariant?.id, slug])

  if (loading)
    return (
      <div className="max-w-[1280px] mx-auto px-4 py-10 text-slate-500">
        در حال بارگذاری...
      </div>
    )

  if (notFound || !product) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 py-20 text-center">
        <h1 className="font-black text-slate-900 text-xl">محصول یافت نشد</h1>
        <p className="mt-2 text-slate-500 text-sm">
          محصول موردنظر موجود نیست یا آدرس آن تغییر کرده است.
        </p>
        <Link
          to={ROUTES.home}
          className="inline-flex items-center gap-2 mt-6 h-11 px-6 rounded-full bg-slate-950 text-white font-bold"
        >
          <ArrowLeft size={16} /> بازگشت به فروشگاه
        </Link>
      </div>
    )
  }

  const cartBusy =
    variantPending ||
    cartState.phase === 'idle' ||
    cartState.phase === 'loading' ||
    cartState.phase === 'merging' ||
    (selectedVariant != null &&
      cartState.pendingVariantIds.includes(selectedVariant.id))
  const previousPrice = selectedVariant?.previousPrice ?? null
  const discountPercent = selectedVariant ? verifiedDiscountPercent({ price: selectedVariant.price, oldPrice: previousPrice }) : null
  const stockStatus = selectedVariant?.stockStatus ?? product.stockStatus

  async function handleAdd() {
    if (!available || !selectedVariant || variantPending) return
    try {
      const added = await add(selectedVariant.id, chosenQuantity)
      if (added) {
        setChosen(null)
        show(
          chosenQuantity > 1
            ? `${toPersianDigits(chosenQuantity)} عدد به سبد خرید افزوده شد`
            : 'به سبد خرید افزوده شد',
        )
      }
    } catch (error) {
      show(commerceErrorMessage(error))
    }
  }

  // Structured data uses only values that actually exist in the API response;
  // counts and dates that are not returned are never invented (spec §7).
  const structuredData: Record<string, unknown>[] = []
  if (!serverStructuredData) {
    const baseUrl = ROUTES.product(product.slug)
    const offerUrl = selectedVariant && selectedVariant !== defaultCatalogVariant(variants)
      ? variantUrl(baseUrl, selectedVariant.id)
      : baseUrl
    const productData = productStructuredData(product, offerUrl, richTextToPlainText(product.description ?? ''), selectedVariant, undefined, initialReviews)
    if (productData) structuredData.push(productData)
  }
  for (const media of serverStructuredData ? [] : product.media) {
    if (media.kind !== 'VIDEO') continue
    const videoData: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: `${product.name} — ویدیو`,
      description: media.description,
      thumbnailUrl: media.poster.sources.map((source) => source.url),
      contentUrl: media.sources[0]?.url,
    }
    if (media.durationMs > 0)
      videoData.duration = `PT${Math.round(media.durationMs / 1000)}S`
    structuredData.push(videoData)
  }

  return (
    <div className="max-w-[1280px] mx-auto px-4 pt-5 pb-8 lg:px-6 lg:py-8">
      {!serverStructuredData && structuredData.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
        />
      )}
      <nav aria-label="مسیر محصول" className="text-xs text-slate-400 mb-4">
        <Link to={ROUTES.home} className="hover:text-brand-700">
          خانه
        </Link>
        <span className="mx-1">/</span>
        {product.category && (
          <>
            <Link
              to={ROUTES.category(product.category.slug)}
              className="hover:text-brand-700"
            >
              {product.category.name}
            </Link>
            <span className="mx-1">/</span>
          </>
        )}
        <span className="inline-block max-w-[16rem] truncate align-bottom font-bold text-slate-600 sm:max-w-[32rem]">
          {product.name}
        </span>
      </nav>

      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,0.88fr)] lg:gap-8">
        <MediaGallery
          media={product.media}
          productName={product.name}
          badge={product.badge}
          fallbackImage={product.image}
        />

        <div className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-3 lg:self-start lg:p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-lg font-black leading-8 text-slate-900 sm:text-xl lg:text-2xl">{product.name}</h1>
            <div className="flex items-start gap-2">
              <ProductProjectActions key={selectedVariant?.id ?? product.id}
                productName={product.name} productSlug={product.slug} productImage={product.image}
                variantId={selectedVariant?.id} quantity={selectedQuantity} hasGuide={Boolean(product.description)} />
              <CompareProductButton slug={product.slug} name={product.name} image={product.image} />
              <button type="button" aria-label={wishlisted ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'} aria-pressed={wishlisted} onClick={() => { void setWishlisted(product.slug, !wishlisted).catch(() => show('ذخیرهٔ علاقه‌مندی انجام نشد؛ دوباره تلاش کنید یا فضای فهرست را بررسی کنید.')) }} className="flex size-11 shrink-0 items-center justify-center rounded-full border border-brand-200 text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"><Heart size={21} fill={wishlisted ? 'currentColor' : 'none'} aria-hidden="true" /></button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {product.brand && (
              <span className="text-sm font-black text-slate-500">
                {product.brandSlug ? <Link to={`/brands/${encodeURIComponent(product.brandSlug)}`} className="underline underline-offset-4">{product.brand}</Link> : product.brand}
              </span>
            )}
            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold border border-slate-200 text-slate-600">
              {STOCK_LABEL[stockStatus]}
            </span>
            {selectedVariant?.sku && <span className="inline-flex max-w-full items-baseline gap-1 text-xs text-slate-700">
              <span className="shrink-0">کد کالا</span>
              <bdi dir="ltr" className="break-all font-semibold">{selectedVariant.sku}</bdi>
            </span>}
          </div>

          {initialReviews && initialReviews.summary.count > 0 && initialReviews.summary.average !== null && (
            <a href="#reviews" className="mt-2 flex items-center gap-1.5 text-sm">
              <RatingStars value={initialReviews.summary.average} size={14} />
              <span className="font-bold text-slate-900">{toPersianDigits(initialReviews.summary.average)}</span>
              <span className="text-slate-600">({toPersianDigits(initialReviews.summary.count)} نظر)</span>
            </a>
          )}

          {product.variants.length > 1 && (
            <fieldset className="mt-5" data-help="product-variants">
              <legend className="text-sm font-black text-slate-900">
                <span className="me-2"><HelpHint target="product-variants" label="انتخاب تنوع" /></span>انتخاب تنوع
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {product.variants.map((variant) => {
                  const label =
                    variant.title ||
                    variant.attributes
                      .map((value) => value.optionLabel)
                      .join(' / ') ||
                    variant.sku
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      aria-pressed={variant.id === selectedVariant?.id}
                      aria-disabled={variantPending || undefined}
                      onClick={() => {
                        if (variantPending) return
                        if (!serverStructuredData) {
                          setSelectedVariantId(variant.id)
                        } else if (requestedVariantId !== variant.id) {
                          startVariantChange(() => {
                            void navigate(variantUrl(ROUTES.product(product.slug), variant.id), { preventScrollReset: true })
                          })
                        }
                      }}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${variant.id === selectedVariant?.id ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-700'} disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          )}

          <div id="product-quantity-tiers" className="scroll-mt-24"><QuantityPricing line={commerceLine} disabled={cartBusy} choose={quantity => {
            if (!selectedVariant) return
            if (inCart) void setQuantity(selectedVariant.id, quantity).catch(error => show(commerceErrorMessage(error)))
            else setChosen({ variantId: selectedVariant.id, quantity })
          }} /></div>

          <nav aria-label="راهنمای محصول" className="flex flex-wrap gap-3 text-xs font-bold text-blue-900">
            {selectedVariant && selectedVariant.attributes.length > 0 && <a className="underline" href="#product-variant-specs">مشخصات فنی</a>}
            {product.description && <a className="underline" href="#product-description-heading">راهنمای انتخاب و نصب</a>}
            <a className="underline" href="#reviews">دیدگاه‌ها</a>
          </nav>
        </div>

        <div className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <ProductPurchaseDock key={product.id}>
            <ProductQuantityPrice line={commerceLine} quantity={selectedQuantity}
              fallback={selectedVariant?.price ?? (product.priceAvailable === false ? null : product.price)}
              startingAt={!selectedVariant && Boolean(product.isStartingPrice)}
              pending={estimate.pending} failed={estimate.failed} retry={estimate.retry} />
            {!commerceLine?.current && previousPrice && discountPercent !== null && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-sm text-slate-500 line-through">{formatToman(previousPrice.amount)}</span>
                <span className="rounded-full bg-red-700 px-2 py-1 text-xs font-black text-white">٪{toPersianDigits(discountPercent)} تخفیف</span>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2 sm:gap-3">
              {selectedVariant && (inCart || available) && (
                <QuantityStepper
                  key={`${selectedVariant.id}:${inCart ? 'cart' : 'new'}`}
                  value={inCart ? qty : chosenQuantity}
                  max={
                    inCart
                      ? available
                        ? Math.min(MAX_CART_LINE_QUANTITY, cartLine?.available ?? 0)
                        : 0
                      : MAX_CART_LINE_QUANTITY
                  }
                  maxReason={
                    inCart && (cartLine?.available ?? 0) < MAX_CART_LINE_QUANTITY ? 'stock' : 'limit'
                  }
                  onCommit={(quantity) =>
                    inCart
                      ? setQuantity(selectedVariant.id, quantity)
                      : setChosen({ variantId: selectedVariant.id, quantity })
                  }
                  onRemove={inCart ? () => setQuantity(selectedVariant.id, 0) : undefined}
                  describeError={commerceErrorMessage}
                  disabled={
                    variantPending ||
                    cartState.phase === 'idle' ||
                    cartState.phase === 'loading' ||
                    cartState.phase === 'merging' ||
                    (!inCart && cartBusy)
                  }
                />
              )}
              {inCart ? null : (
                <button
                  type="button"
                  data-help="add-to-cart"
                  onClick={() => void handleAdd()}
                  disabled={!available || cartBusy}
                  className="min-w-0 flex-1 basis-0 h-12 rounded-xl bg-blue-900 px-2 text-sm leading-tight text-white font-black min-[360px]:whitespace-nowrap sm:basis-auto sm:text-base hover:bg-blue-950 disabled:bg-slate-300 disabled:cursor-not-allowed transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"
                >
                  <span className="inline-flex items-center gap-2">
                    <ShoppingBag size={18} aria-hidden="true" className="hidden min-[400px]:inline" />
                    {variantPending
                      ? 'در حال تغییر تنوع…'
                      : cartBusy
                        ? 'در حال آماده‌سازی سبد…'
                      : !selectedVariant
                        ? 'تنوع قابل فروش موجود نیست'
                        : available
                          ? 'افزودن به سبد خرید'
                          : 'ناموجود'}
                  </span>
                </button>
              )}

              <button
                type="button"
                data-help="view-cart"
                onClick={() => navigate(ROUTES.cart)}
                className={`flex h-12 shrink-0 items-center justify-center rounded-full border-2 border-slate-900 font-black hover:bg-slate-900 hover:text-white transition sm:grow-0 sm:px-6 ${inCart ? 'grow px-4' : 'w-12 sm:w-auto'}`}
              >
                {/* Icon-only beside the add button on phones, so the purchase row stays on one line. */}
                {!inCart && <ShoppingCart size={20} aria-hidden="true" className="sm:hidden" />}
                <span className={inCart ? '' : 'sr-only sm:not-sr-only'}>مشاهده سبد</span>
              </button>
            </div>
          </ProductPurchaseDock>
          {selectedVariant && <ProductAlertControls key={selectedVariant.id} variantId={selectedVariant.id} outOfStock={selectedVariant.stockStatus === 'OUT_OF_STOCK'} />}

          <DeliveryEstimate estimate={estimate} />
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">
            <span className="flex items-center gap-1.5">
              <Truck size={15} /> هزینه ارسال پس از ثبت آدرس محاسبه می‌شود
            </span>
          </div>
        </div>
      </div>

      <div className="mt-8 space-y-8 lg:mt-12">
        {selectedVariant && selectedVariant.attributes.length > 0 && (
          <section id="product-variant-specs" aria-label="ویژگی‌های تنوع انتخاب‌شده" className="scroll-mt-24">
            <h2 className="text-sm font-black text-slate-900">مشخصات تنوع</h2>
            <dl
              data-testid="product-attributes"
              className="mt-3 grid divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 lg:grid-cols-2 lg:gap-x-8"
            >
              {selectedVariant.attributes.map(value => (
                <div
                  key={value.attributeCode}
                  className="grid min-w-0 grid-cols-2 gap-3 py-3 text-sm"
                >
                  <dt className="text-slate-600">{value.attributeName}</dt>
                  <dd className="font-bold text-slate-900">
                    {value.optionLabel}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {product.description && (
          <section
            aria-labelledby="product-description-heading"
            className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 lg:p-8"
          >
            <h2
              id="product-description-heading"
              className="mb-4 scroll-mt-24 text-lg font-black text-slate-900"
            >
              توضیحات و راهنمای محصول
              <span className="ms-2"><HelpHint target="add-to-cart" label="خرید این کالا" /></span>
            </h2>
            <RichText
              html={product.description}
              className="text-sm leading-8 text-slate-700 sm:text-base"
            />
          </section>
        )}

        <ProductReviews key={product.slug} slug={product.slug} initial={initialReviews} />
      </div>
    </div>
  )
}
