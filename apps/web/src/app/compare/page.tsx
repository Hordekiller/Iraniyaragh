import Link from 'next/link'
import { RemoveComparedProduct } from '../../components/product/CompareProducts'
import { PurchaseButtons } from '../../components/product/ProductCard'
import { comparisonHref, comparisonSlugs } from '../../lib/comparison'
import { formatToman, toPersianDigits } from '../../lib/format'
import { ROUTES } from '../../lib/routes'
import { catalogApi } from '../../server/catalog'
import { entityPath, isProductionDiscovery, validSlug, type SearchParams } from '../../server/policy'
import { CatalogError } from '../../services/catalog/errors'
import type { CatalogProduct, StockStatus } from '../../services/catalog/types'

export function generateMetadata() {
  return { title: 'مقایسه محصولات | ایرانی یراق', robots: { index: false, follow: isProductionDiscovery() } }
}

const stockLabels: Record<StockStatus, string> = {
  IN_STOCK: 'موجود',
  LOW_STOCK: 'موجودی محدود',
  OUT_OF_STOCK: 'ناموجود',
  UNKNOWN: 'وضعیت موجودی در دسترس نیست',
}

function productAttributes(product: CatalogProduct) {
  const attributes = new Map<string, { name: string; options: Set<string> }>()
  for (const variant of product.variants) {
    for (const attribute of variant.attributes) {
      const current = attributes.get(attribute.attributeCode) ?? { name: attribute.attributeName, options: new Set<string>() }
      current.options.add(attribute.optionLabel)
      attributes.set(attribute.attributeCode, current)
    }
  }
  return attributes
}

export default async function ComparePage({ searchParams }: Readonly<{ searchParams: Promise<SearchParams> }>) {
  const params = await searchParams
  const differencesOnly = params.differences === '1'
  const slugs = comparisonSlugs(params.product).filter(validSlug)
  const api = catalogApi()
  const results = await Promise.all(slugs.map(async slug => {
    try {
      return { slug, product: await api.getProductBySlug(slug) }
    } catch (error) {
      if (error instanceof CatalogError && error.statusCode === 404) return { slug, product: null }
      throw error
    }
  }))
  const unavailable = results.filter(({ product }) => product === null)
  const productsById = new Map<string, { slugs: string[]; product: CatalogProduct; attributes: ReturnType<typeof productAttributes> }>()
  for (const { slug, product } of results) {
    if (!product) continue
    const existing = productsById.get(product.id)
    if (existing) existing.slugs.push(slug)
    else productsById.set(product.id, { slugs: [slug], product, attributes: productAttributes(product) })
  }
  const products = [...productsById.values()]
  const categories = new Set(products.map(({ product }) => product.category?.id))
  const categoriesDiffer = products.length > 1 && (categories.size > 1 || categories.has(undefined))
  const attributeRows = new Map<string, { name: string; code: string; categoryId?: string; productId?: string }>()
  for (const { attributes, product } of products) {
    for (const [code, attribute] of attributes) {
      const categoryId = product.category?.id
      const productId = categoryId ? undefined : product.id
      const key = JSON.stringify([categoryId, productId, code])
      const suffix = categoriesDiffer ? ` (${product.category?.name ?? product.name})` : ''
      attributeRows.set(key, { name: attribute.name + suffix, code, categoryId, productId })
    }
  }
  const rows = [
    { name: 'دسته‌بندی', key: 'category', values: products.map(({ product }) => product.category?.name) },
    { name: 'برند', key: 'brand', values: products.map(({ product }) => product.brand) },
    { name: 'قیمت', key: 'price', values: products.map(({ product }) => product.priceAvailable === false ? null : `${product.isStartingPrice ? 'از ' : ''}${formatToman(product.price.amount)}`) },
    { name: 'موجودی', key: 'stock', values: products.map(({ product }) => stockLabels[product.stockStatus]) },
    { name: 'امتیاز مشتریان', key: 'rating', values: products.map(({ product }) => product.rating !== null && product.reviews > 0
      ? `${toPersianDigits(product.rating)} از ۵ (${toPersianDigits(product.reviews)} نظر)` : null) },
    { name: 'سایز و مدل', key: 'variants', highlight: !categoriesDiffer, values: products.map(({ product }) => product.variants.length > 1
      ? product.variants.map(variant => variant.title || variant.attributes.map(attribute => attribute.optionLabel).join(' / ') || variant.sku).join('، ') : null) },
    ...Array.from(attributeRows, ([key, row]) => ({
      name: row.name, key, highlight: !categoriesDiffer, values: products.map(({ attributes, product }) => {
        if (row.productId ? row.productId !== product.id : row.categoryId !== product.category?.id) return 'قابل مقایسه نیست'
        return Array.from(attributes.get(row.code)?.options ?? []).sort((a, b) => a.localeCompare(b, 'fa')).join('، ')
      }),
    })),
  ].map(row => ({ ...row, different: row.highlight !== false && new Set(row.values.map(value => value || null)).size > 1 }))
  const visibleRows = differencesOnly ? rows.filter(row => row.different) : rows
  const rowHeadingClass = 'sticky start-0 z-10 w-24 min-w-24 border-e border-slate-200 bg-slate-50 p-2 text-start sm:w-40 sm:min-w-40 sm:p-3'

  return <div className="mx-auto max-w-[1280px] px-4 py-7 lg:px-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <h1 id="compare-heading" className="text-2xl font-black">مقایسه محصولات</h1>
      <div className="flex flex-wrap gap-x-4">
        {products.length >= 2 && <Link data-help="compare-differences" className="inline-flex min-h-11 items-center rounded-lg bg-brand-50 px-3 text-sm font-bold text-brand-900 hover:bg-brand-100" href={comparisonHref(slugs, !differencesOnly)}>
          {differencesOnly ? 'نمایش همه مشخصات' : 'فقط تفاوت‌ها'}
        </Link>}
        <Link className="inline-flex min-h-11 items-center font-bold text-brand-900 underline" href={ROUTES.catalog}>انتخاب از کاتالوگ</Link>
      </div>
    </div>
    {unavailable.length > 0 && <div className="mb-4 text-sm text-slate-700">
      <p role="status">بعضی از کالاهای انتخاب‌شده دیگر در کاتالوگ در دسترس نیستند.</p>
      <RemoveComparedProduct removeSlugs={unavailable.map(({ slug }) => slug)} slugs={slugs} differencesOnly={differencesOnly} />
    </div>}
    {products.length < 2 && <p className="mb-4 text-sm text-slate-700">برای مقایسه، حداقل دو کالا از کاتالوگ انتخاب کنید.</p>}
    {categoriesDiffer && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      این کالاها دسته‌بندی یکسانی ندارند. ویژگی‌های فنی هر دسته جداگانه نمایش داده می‌شوند.
    </p>}
    {products.length > 0 && <div tabIndex={0} role="region" aria-label="جدول مقایسه محصولات" className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700">
      <table className="w-full border-separate border-spacing-0 text-start text-sm">
        <thead>
          <tr>
            <th scope="col" className={rowHeadingClass}>مشخصات</th>
            {products.map(({ slugs: productSlugs, product }) => <th key={product.id} scope="col" className="min-w-40 max-w-64 border-e border-slate-200 p-3 text-start align-top last:border-e-0">
              <Link href={entityPath('products', product.slug)} className="block font-bold text-slate-900 hover:underline">
                {product.image && <img src={product.image} alt="" width={96} height={96} className="mb-2 size-24 object-contain" />}
                {product.name}
              </Link>
              <RemoveComparedProduct removeSlugs={productSlugs} slugs={slugs} name={product.name} differencesOnly={differencesOnly} />
              <div className="space-y-2">
                <Link href={entityPath('products', product.slug)} className="inline-flex min-h-11 items-center text-sm font-bold text-slate-800 underline">مشاهده محصول</Link>
                {product.variants.some(variant => variant.stockStatus === 'IN_STOCK' || variant.stockStatus === 'LOW_STOCK') && <PurchaseButtons product={product} showQuickBuy={false} />}
              </div>
            </th>)}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map(row => <tr key={row.key}>
            <th scope="row" className={`${rowHeadingClass} border-t`}>{row.name}</th>
            {row.values.map((value, index) => <td key={products[index].product.id} className={`border-e border-t border-slate-200 p-3 align-top last:border-e-0 ${row.different ? 'bg-brand-50 font-semibold text-brand-950' : 'text-slate-700'}`}>{value || 'ثبت نشده'}</td>)}
          </tr>)}
          {!visibleRows.length && <tr><td colSpan={products.length + 1} className="border-t border-slate-200 p-4 text-slate-700">تفاوتی در مشخصات قابل مقایسه ثبت نشده است.</td></tr>}
        </tbody>
      </table>
    </div>}
  </div>
}
