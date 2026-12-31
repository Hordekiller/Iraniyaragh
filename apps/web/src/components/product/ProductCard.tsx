'use client'

import { useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Heart, ShoppingCart, Store, Truck } from 'lucide-react'
import { RatingStars } from './RatingStars'
import type { CatalogProduct, CatalogVariant } from '../../services/catalog/types'
import { formatToman, toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { verifiedDiscountPercent } from '../../lib/discount'
import { campaignBadgeFor, shippingNoticeFor } from '../../lib/campaign'
import { useCampaigns } from '../../state/use-campaigns'
import { CatalogContext } from '../../state/catalog-context'
import { CartContext, useCart, type CartContextValue } from '../../state/cart-context'
import { shopEvent } from '../analytics/shop-events'
import { ToastContext, useToast, type ToastContextValue } from '../feedback/toast-context'
import { commerceErrorMessage } from '../../services/commerce/errors'
import { VariantSelect } from './VariantSelect'
import { setWishlisted, subscribeWishlist, wishlistSlugs } from '../../lib/wishlist'
import { useShopNavigation } from '../../lib/shop-navigation'
import { QuantityPricing } from '../commerce/CommerceEstimatePanel'
import { useCommerceEstimate } from '../commerce/useCommerceEstimate'
import { CompareProductButton } from './CompareProducts'

const STOCK_LABEL: Record<CatalogProduct['stockStatus'], string> = {
  IN_STOCK: 'موجود',
  LOW_STOCK: 'فقط چند عدد باقی مانده',
  OUT_OF_STOCK: 'ناموجود',
  UNKNOWN: 'وضعیت موجودی در دسترس نیست',
}

const STOCK_CLASS: Record<CatalogProduct['stockStatus'], string> = {
  IN_STOCK: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  LOW_STOCK: 'bg-amber-50 text-amber-700 border-amber-200',
  OUT_OF_STOCK: 'bg-slate-100 text-slate-700 border-slate-200',
  UNKNOWN: 'bg-slate-100 text-slate-700 border-slate-200',
}

type CardVariant = 'default' | 'offer' | 'shop'
const HOME_ADD_MESSAGE = 'به سبد خرید اضافه شد. می‌تونی تعداد رو داخل سبد خرید تغییر بدی.'

function isSellable(variant: CatalogVariant) {
  return variant.stockStatus === 'IN_STOCK' || variant.stockStatus === 'LOW_STOCK'
}

function useCardPurchase(productId: string, cart: CartContextValue | null, toast: ToastContextValue | null, successMessage = 'به سبد خرید افزوده شد') {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const available = !busy && (cart?.state.phase === 'ready' || cart?.state.phase === 'error')

  async function purchase(variant: CatalogVariant, goToCart: boolean, quantity = 1) {
    if (submitting.current || !available || !cart || !toast || !isSellable(variant) || cart.state.pendingVariantIds.includes(variant.id)) return false
    submitting.current = true
    setBusy(true)
    try {
      if (!await cart.add(variant.id, quantity)) return false
      toast.show(successMessage)
      shopEvent('add_to_cart', { items: [{ item_id: productId, quantity }] })
      if (goToCart) void navigate(ROUTES.cart)
      return true
    } catch (error) {
      toast.show(commerceErrorMessage(error))
      return false
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return { available, purchase, pending: cart?.state.pendingVariantIds ?? [] }
}

export function PurchaseButtons({ product, showQuickBuy = true, showPricing = false, onAdded, successMessage }: {
  product: CatalogProduct; showQuickBuy?: boolean; showPricing?: boolean; onAdded?: () => void; successMessage?: string
}) {
  const { available, purchase, pending } = useCardPurchase(product.id, useCart(), useToast(), successMessage)
  const [selectedId, setSelectedId] = useState(product.variants.length === 1 ? product.variants[0].id : '')
  const selected = product.variants.find(variant => variant.id === selectedId)
  const [chosen, setChosen] = useState<{ id: string; quantity: number } | null>(null)
  const quantity = chosen && chosen.id === selectedId ? chosen.quantity : 1
  const canPurchase = available && selected && isSellable(selected) && !pending.includes(selected.id)

  async function submit(goToCart: boolean) {
    if (canPurchase && await purchase(selected, goToCart, quantity)) onAdded?.()
  }

  return (
    <div className="mt-auto space-y-2">
      <VariantSelect variants={product.variants} value={selectedId} onChange={id => { setSelectedId(id); setChosen(null) }} />
      {showPricing && selected && isSellable(selected) && <CardPurchasePricing variant={selected} quantity={quantity} disabled={!canPurchase}
        choose={value => setChosen({ id: selected.id, quantity: value })} />}
      {quantity > 1 && <p className="flex items-center justify-between gap-2 text-xs text-slate-700">
        {toPersianDigits(quantity)} عدد انتخاب شده
        <button type="button" className="min-h-10 rounded-md px-1 font-bold text-indigo-800 underline focus-visible:outline-2" onClick={() => setChosen(null)}>بازگشت به خرید تکی</button>
      </p>}
      {selected && product.variants.length > 1 && <p className="text-sm font-bold text-slate-800">{formatToman(selected.price.amount)}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => void submit(false)} disabled={!canPurchase} className="min-h-11 min-w-0 flex-[3] rounded-xl bg-brand-700 px-1 text-[11px] font-black text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">افزودن به سبد</button>
        {showQuickBuy && <button type="button" onClick={() => void submit(true)} disabled={!canPurchase} className="min-h-11 min-w-0 flex-[2] rounded-xl bg-brand-50 px-1 text-[11px] font-black text-brand-800 hover:bg-brand-100 disabled:cursor-not-allowed disabled:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">خرید سریع</button>}
      </div>
    </div>
  )
}

function CardPurchasePricing({ variant, quantity, disabled, choose }: {
  variant: CatalogVariant; quantity: number; disabled: boolean; choose: (quantity: number) => void
}) {
  const estimate = useCommerceEstimate({ lines: [{ variantId: variant.id, quantity }] })
  return <QuantityPricing line={estimate.value?.lines[0]} choose={choose} disabled={disabled} />
}

function QuickCatalogPurchase({ product, home = false }: { product: CatalogProduct; home?: boolean }) {
  const catalog = useContext(CatalogContext)
  const cart = useContext(CartContext)
  const toast = useContext(ToastContext)
  const { available, purchase } = useCardPurchase(product.id, cart, toast, home ? HOME_ADD_MESSAGE : undefined)
  const [loading, setLoading] = useState(false)
  const resolving = useRef(false)
  const [choice, setChoice] = useState<CatalogProduct | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const current = useRef(true)

  useEffect(() => {
    current.current = true
    return () => { current.current = false }
  }, [])

  useEffect(() => {
    const element = dialog.current
    if (!choice || !element) return
    const opener = trigger.current
    const overflow = document.body.style.overflow
    element.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [choice])

  if (!catalog || !cart || !toast) return null

  const { api } = catalog
  const { show } = toast
  async function start() {
    if (resolving.current || !available) return
    resolving.current = true
    setLoading(true)
    try {
      const detail = product.variants.length ? product : await api.getProductBySlug(product.slug)
      if (!current.current) return
      if (detail.id !== product.id || !detail.variants.some(isSellable)) {
        show('موجودی قابل خرید این محصول تأیید نشد.')
      } else if (detail.variants.length === 1) {
        await purchase(detail.variants[0], false)
      } else {
        setChoice(detail)
      }
    } catch {
      if (current.current) show('دریافت قیمت و موجودی انجام نشد. دوباره تلاش کنید.')
    } finally {
      resolving.current = false
      if (current.current) setLoading(false)
    }
  }

  return <>
    <button ref={trigger} type="button" aria-label={home ? `افزودن به سبد خرید: ${product.name}` : `خرید سریع ${product.name}`}
      aria-haspopup={product.variants.length > 1 ? 'dialog' : undefined} aria-busy={loading} disabled={loading || !available}
      onClick={() => void start()} className={`flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-2 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60 ${home ? 'bg-brand-800 text-xs text-white hover:bg-brand-800 sm:text-sm' : 'mt-2 border border-brand-200 bg-brand-50 text-sm text-brand-950 hover:bg-brand-100'}`}>
      {home && <ShoppingCart size={15} aria-hidden="true" className="shrink-0" />}
      {loading ? 'در حال بررسی…' : home ? 'افزودن به سبد خرید' : 'خرید سریع'}
    </button>
    {choice && <dialog ref={dialog} aria-labelledby={title} onClose={() => setChoice(null)}
      className="fixed inset-x-0 top-auto bottom-0 mx-auto max-h-[90dvh] w-full max-w-lg overflow-auto rounded-t-2xl border border-slate-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-slate-950 backdrop:bg-slate-950/60 sm:inset-y-0 sm:my-auto sm:h-fit sm:w-[calc(100%_-_2rem)] sm:rounded-2xl">
      <h2 id={title} className="text-lg font-black">{choice.name}</h2>
      <p className="mb-4 mt-1 text-sm text-slate-700">مدل موردنظر را انتخاب کنید.</p>
      <PurchaseButtons product={choice} showQuickBuy={false} showPricing={!home} successMessage={home ? HOME_ADD_MESSAGE : undefined} onAdded={() => dialog.current?.close()} />
      <button type="button" onClick={() => dialog.current?.close()} className="mt-3 min-h-11 rounded-lg px-3 text-sm font-bold text-slate-800 underline focus-visible:outline-2 focus-visible:outline-brand-700">بستن</button>
    </dialog>}
  </>
}

export function ProductCard({ product, variant = 'default', homeQuickAdd = false }: { product: CatalogProduct; variant?: CardVariant; homeQuickAdd?: boolean }) {
  const [wishlistError, setWishlistError] = useState(false)
  const wishlisted = useSyncExternalStore(subscribeWishlist, () => wishlistSlugs().includes(product.slug), () => false)
  const shopMode = useShopNavigation()
  const discount = verifiedDiscountPercent(product)
  const campaigns = useCampaigns()
  const campaign = campaignBadgeFor(product, campaigns)
  const shipping = product.stockStatus === 'IN_STOCK' || product.stockStatus === 'LOW_STOCK' ? shippingNoticeFor(campaigns) : null
  const oldToman = discount !== null && product.oldPrice ? product.oldPrice.amount : null
  const soldOut = product.stockStatus === 'OUT_OF_STOCK'
  const href = ROUTES.product(product.slug)
  const shop = variant === 'shop'
  const fallbackPurchase = product.variants.length === 0
  const canQuickAdd = product.priceAvailable !== false && (product.stockStatus === 'IN_STOCK' || product.stockStatus === 'LOW_STOCK')
  const shownPrice = product.priceAvailable === false ? 'قیمت در دسترس نیست' : `${product.isStartingPrice ? 'از ' : ''}${formatToman(product.price.amount)}`

  return (
    <article data-shop-product={product.id} className={`group flex h-full min-w-0 flex-col overflow-hidden rounded-[20px] border transition hover:shadow-lg motion-reduce:transition-none ${homeQuickAdd ? 'home-product-card border-brand-silver bg-[#e8eef5] text-slate-950 shadow-sm hover:border-brand-300' : `bg-white ${variant === 'offer' ? 'border-brand-200 hover:border-brand-300' : 'border-slate-100 hover:border-slate-200'}`}`}>
      {wishlistError && <p role="alert" className="p-2 text-xs text-red-800">ذخیرهٔ علاقه‌مندی انجام نشد؛ دوباره تلاش کنید.</p>}
      <div className={`relative aspect-square overflow-hidden ${homeQuickAdd ? 'bg-white' : 'bg-slate-100 lg:bg-white'} ${shop ? 'm-2 rounded-2xl lg:m-0 lg:rounded-none' : ''} lg:aspect-[4/3]`}>
        <Link to={href} aria-label={`مشاهده تصویر ${product.name}`} className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-700">
          <img src={product.image} alt={product.name} width={400} height={400} decoding="async" loading="lazy" className={`h-full w-full object-contain p-3 transition duration-500 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 lg:p-2 ${soldOut ? 'opacity-60' : ''}`} />
        </Link>
        {shopMode && <button type="button" aria-label={`${wishlisted ? 'حذف از' : 'افزودن به'} علاقه‌مندی‌ها: ${product.name}`} aria-pressed={wishlisted} onClick={() => { setWishlistError(false); void setWishlisted(product.slug, !wishlisted).catch(() => setWishlistError(true)) }} className="absolute bottom-2 left-2 flex size-11 items-center justify-center rounded-full bg-white/95 text-brand-800 shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"><Heart size={19} aria-hidden="true" fill={wishlisted ? 'currentColor' : 'none'} /></button>}
        {discount !== null && <span className="absolute top-2 left-2 rounded-full bg-brand-800 px-2 py-1 text-[10px] font-black text-white lg:px-2.5 lg:text-[11px]">{toPersianDigits(discount)}٪ تخفیف</span>}
        {campaign && <span className={`absolute bottom-2 right-2 rounded-full px-2 py-1 text-[10px] font-black text-white lg:px-2.5 lg:text-[11px] ${campaign.scheduled ? 'bg-slate-700' : 'bg-emerald-700'}`}>{campaign.label}</span>}
        {product.badge && !(discount !== null && product.badge.includes('تخفیف')) && <span className="absolute top-2 right-2 rounded-full bg-brand-800 px-2 py-1 text-[10px] font-black text-white lg:px-2.5 lg:text-[11px]">{product.badge}</span>}
      </div>

      <div className={`flex min-w-0 flex-1 flex-col ${shop ? 'p-2 pt-1' : 'p-3'} lg:p-4`}>
        <div className="hidden min-h-4 text-xs font-bold text-slate-500 lg:block">{product.brand}</div>
        <h3 className={`line-clamp-2 min-h-10 text-[13px] font-bold leading-5 text-slate-900 ${shop ? 'text-start' : 'text-center'} lg:text-start`}>
          <Link to={href} className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">{product.name}</Link>
        </h3>
        {product.rating != null && product.reviews > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs"><RatingStars value={product.rating} size={11} /><span className="relative font-bold text-slate-900">{toPersianDigits(product.rating)}<span className="sr-only"> از ۵ ستاره</span></span><span className="text-slate-600">({toPersianDigits(product.reviews)})</span></div>}

        {shipping && <div data-shipping-campaign className="my-2 flex min-w-0 items-start gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-1.5 py-1.5 text-start text-sky-950 sm:gap-2 sm:px-2.5">
          <Truck size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-sky-800" />
          <p className="min-w-0 [overflow-wrap:anywhere] leading-[1.4]">
            <span className="block text-[11px] font-black sm:text-xs">{shipping.title}</span>
            <span className="block pt-0.5 text-[11px] font-medium text-sky-900 sm:text-xs">{shipping.condition}</span>
          </p>
        </div>}

        {shop ? (
          <div className="mt-auto flex min-h-12 items-center justify-between gap-1 rounded-xl bg-brand-50 p-1.5 lg:hidden">
            <span className="min-w-0 text-[12px] font-black text-slate-900">{shownPrice}</span>
            <Link to={href} aria-label={`مشاهده ${product.name}`} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2"><Store size={20} aria-hidden="true" /></Link>
          </div>
        ) : (
          <div className="flex flex-1 flex-col lg:hidden">
            <div className={`mt-2 flex items-center justify-center gap-1 text-[10px] font-bold ${STOCK_CLASS[product.stockStatus].split(' ').find(c => c.startsWith('text-'))}`}><span className={`size-2 rounded-full ${soldOut || product.stockStatus === 'UNKNOWN' ? 'bg-slate-400' : product.stockStatus === 'LOW_STOCK' ? 'bg-amber-500' : 'bg-emerald-600'}`} aria-hidden="true" />{STOCK_LABEL[product.stockStatus]}</div>
            <div className="mt-2 text-center"><strong className="block text-[15px] font-black text-slate-900">{shownPrice}</strong>{oldToman != null && <span className={`text-xs line-through ${homeQuickAdd ? 'text-[#475569]' : 'text-slate-500'}`}>{formatToman(oldToman)}</span>}</div>
            {!homeQuickAdd && (fallbackPurchase ? <div className="mt-auto pt-2"><Link to={href} className="flex min-h-11 items-center justify-center rounded-xl bg-brand-700 px-2 text-center text-[11px] font-black text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">مشاهده محصول</Link></div> : <PurchaseButtons product={product} />)}
          </div>
        )}

        <div className="hidden lg:flex lg:flex-1 lg:flex-col"><div className="mt-3 mb-3 flex items-baseline gap-1.5"><span className="text-[15px] font-black text-slate-900">{shownPrice}</span></div>{oldToman != null && <div className="text-xs text-slate-600 line-through">{formatToman(oldToman)}</div>}<div className={`mt-auto inline-flex self-start rounded-full border px-2.5 py-1 text-[11px] font-bold ${STOCK_CLASS[product.stockStatus]}`}>{STOCK_LABEL[product.stockStatus]}</div></div>
        {homeQuickAdd ? (
          <div className={`mt-2 grid gap-1.5 ${canQuickAdd ? 'grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'grid-cols-1'}`}>
            {canQuickAdd && <QuickCatalogPurchase product={product} home />}
            <Link to={href} aria-label={`دیدن محصول: ${product.name}`}
              className="home-product-card-details flex min-h-11 min-w-0 items-center justify-center rounded-lg border border-brand-700 bg-white px-1 py-1 text-center text-xs font-bold leading-tight text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:text-sm">
              دیدن محصول
            </Link>
          </div>
        ) : shop && canQuickAdd && <QuickCatalogPurchase product={product} />}
        <CompareProductButton slug={product.slug} name={product.name} image={product.image} />
      </div>
    </article>
  )
}
