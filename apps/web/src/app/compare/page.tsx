import Link from 'next/link'
import { RemoveComparedProduct } from '../../components/product/CompareProducts'
import { comparisonSlugs } from '../../lib/comparison'
import { formatToman } from '../../lib/format'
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
  const slugs = comparisonSlugs((await searchParams).product).filter(validSlug)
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
  const attributeNames = new Map(products.flatMap(({ attributes }) => [...attributes].map(([code, attribute]) => [code, attribute.name] as const)))
  const rows = [
    { name: 'دسته‌بندی', key: 'category', values: products.map(({ product }) => product.category?.name) },
    { name: 'برند', key: 'brand', values: products.map(({ product }) => product.brand) },
    { name: 'قیمت', key: 'price', values: products.map(({ product }) => product.priceAvailable === false ? null : `${product.isStartingPrice ? 'از ' : ''}${formatToman(product.price.amount)}`) },
    { name: 'موجودی', key: 'stock', values: products.map(({ product }) => stockLabels[product.stockStatus]) },
    ...Array.from(attributeNames, ([code, name]) => ({
      name, key: `attribute:${code}`, values: products.map(({ attributes }) => Array.from(attributes.get(code)?.options ?? []).join('، ')),
    })),
  ]

  return <div className="mx-auto max-w-[1280px] px-4 py-7 lg:px-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-black">مقایسه محصولات</h1>
      <Link className="inline-flex min-h-11 items-center font-bold text-orange-900 underline" href={ROUTES.catalog}>انتخاب از کاتالوگ</Link>
    </div>
    {unavailable.length > 0 && <div className="mb-4 text-sm text-slate-700">
      <p role="status">بعضی از کالاهای انتخاب‌شده دیگر در کاتالوگ در دسترس نیستند.</p>
      <RemoveComparedProduct removeSlugs={unavailable.map(({ slug }) => slug)} slugs={slugs} />
    </div>}
    {products.length < 2 && <p className="mb-4 text-sm text-slate-700">برای مقایسه، حداقل دو کالا از کاتالوگ انتخاب کنید.</p>}
    {products.length > 0 && <div tabIndex={0} role="region" aria-label="جدول مقایسه محصولات" className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700">
      <table className="w-full border-collapse text-start text-sm">
        <thead>
          <tr>
            <th scope="col" className="bg-slate-50 p-3 text-start">مشخصات</th>
            {products.map(({ slugs: productSlugs, product }) => <th key={product.id} scope="col" className="min-w-40 border-s border-slate-200 p-3 text-start align-top">
              <Link href={entityPath('products', product.slug)} className="block font-bold text-slate-900 hover:underline">
                {product.image && <img src={product.image} alt="" width={96} height={96} className="mb-2 size-24 object-contain" />}
                {product.name}
              </Link>
              <RemoveComparedProduct removeSlugs={productSlugs} slugs={slugs} name={product.name} />
            </th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <tr key={row.key} className="border-t border-slate-200">
            <th scope="row" className="bg-slate-50 p-3 text-start">{row.name}</th>
            {row.values.map((value, index) => <td key={products[index].product.id} className="border-s border-slate-200 p-3">{value || 'در دسترس نیست'}</td>)}
          </tr>)}
        </tbody>
      </table>
    </div>}
  </div>
}
