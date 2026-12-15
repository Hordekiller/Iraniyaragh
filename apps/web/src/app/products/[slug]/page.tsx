import { ProductIsland } from '../../../components/next/Storefront'
import { ProductGrid } from '../../../components/product/ProductGrid'
import { ProductBuyingGuide } from '../../../components/product/ProductBuyingGuide'
import { productForRoute, eligibility, complementaryProducts } from '../../../server/catalog'
import { productReviews } from '../../../server/reviews'
import { entityPath, metadataFor, type SearchParams } from '../../../server/policy'
import { JsonLd, breadcrumb, productJsonLd, metadataParagraph } from '../../../server/structured-data'

import { validVariantQuery, requestedCatalogVariant } from '../../../services/catalog/variants'
import { productMetaDescription } from '@iranyaragh/seo-metadata'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> }
export async function generateMetadata({ params, searchParams }: Props) {
  const { slug } = await params
  const query = await searchParams
  const item = await productForRoute(slug, query)
  const indexable = await eligibility('products', item.slug)
  const cover = item.media.find(media => media.kind === 'IMAGE')
  // Share previews use the widest rendition, with its real dimensions and the image's own alt text.
  const widest = cover?.sources.reduce<(typeof cover.sources)[number] | undefined>((best, source) => (!best || source.width > best.width ? source : best), undefined)
  const image = widest && cover ? { url: widest.url, width: widest.width, height: widest.height, alt: cover.alt || item.name } : undefined
  return metadataFor({ title: item.seoTitle?.trim() || item.name, description: item.seoDescription?.trim() || productMetaDescription({ name: item.name, descriptionText: metadataParagraph(item.description), brandName: item.brand }), path: entityPath('products', item.slug), indexable: indexable && validVariantQuery(item.variants, query), image, ogTitle: item.seoOgTitle, ogDescription: item.seoOgDescription })
}
export default async function Page({ params, searchParams }: Props) {
  const { slug } = await params
  const query = await searchParams
  const item = await productForRoute(slug, query)
  const [indexable, reviews, complements] = await Promise.all([eligibility('products', item.slug), productReviews(item.slug), complementaryProducts(item.slug)])
  const crumbs = [{ name: 'خانه', path: '/' }, ...(item.category ? [{ name: item.category.name, path: entityPath('categories', item.category.slug) }] : []), { name: item.name, path: entityPath('products', item.slug) }]
  const selected = requestedCatalogVariant(item.variants, query.variant)
  const schema = productJsonLd(item, reviews, selected?.id)
  const canIndex = indexable && validVariantQuery(item.variants, query)
  return <>{canIndex && <JsonLd data={[...(schema ? [schema] : []), breadcrumb(crumbs)]} />}<ProductIsland key={`${item.id}:${selected?.id ?? ''}`} product={item} reviews={reviews} />
    {canIndex && <ProductBuyingGuide slug={item.slug} />}
    {complements.length > 0 && <section aria-labelledby="product-complements" className="mx-auto max-w-[1280px] px-4 pb-10 lg:px-6">
      <h2 id="product-complements" className="mb-4 text-lg font-black text-slate-900">محصولات مکمل</h2>
      <ProductGrid products={complements} />
    </section>}
  </>
}
