import type { PublicReviewList } from '@iranyaragh/contracts'
import type { CatalogProduct } from '../services/catalog/types'
import { defaultCatalogVariant } from '../services/catalog/variants'
import { variantUrl } from '../services/catalog/variants'
import { SITE_NAME } from './site-config'

/** Merchant descriptions summarize the visible product copy, not the full article. */
function boundedDescription(description: string, limit: number, minimumWordBoundary: number) {
  const text = description.trim()
  if (text.length <= limit) return text
  const chars = [...text]
  if (chars.length <= limit) return text
  const excerpt = chars.slice(0, limit).join('')
  const boundary = excerpt.lastIndexOf(' ')
  return (boundary >= minimumWordBoundary ? excerpt.slice(0, boundary) : excerpt).trim()
}

const MERCHANT_ITEM_ID_LIMIT = 50
const VARIANT_ID_PREFIX = 'iyv-'

/** Google maps Product.sku to a 50-character merchant item ID. Keep valid SKUs;
 * for overlength SKUs, use the catalog variant's existing immutable primary key.
 * Reserve the fallback namespace so it cannot collide with a literal SKU. */
function merchantSku(variant: CatalogProduct['variants'][number]) {
  const { sku, id } = variant
  if (sku && [...sku].length <= MERCHANT_ITEM_ID_LIMIT && !sku.toLowerCase().startsWith(VARIANT_ID_PREFIX)) return sku
  const alternate = VARIANT_ID_PREFIX + id
  if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(id) && alternate.length <= MERCHANT_ITEM_ID_LIMIT) return alternate
  return undefined
}

/** Describe a real sellable choice with its published price and inventory state. */
export function productStructuredData(product: CatalogProduct, url: string, description: string, variant = defaultCatalogVariant(product.variants), sellerName = SITE_NAME, reviews: PublicReviewList | null = null) {
  // An incomplete Product fails Google's required-properties contract. Missing
  // catalog prices are not free offers; breadcrumbs/content remain available.
  if (!variant || product.priceAvailable === false || variant.price?.currency !== 'IRR' || !/^\d+$/u.test(variant.price.amount)) return null
  // One widest usable rendition per gallery image, without thumbnail duplication.
  const images = [...new Set(product.media.filter(item => item.kind === 'IMAGE').flatMap(item => {
    for (const source of [...item.sources].sort((a, b) => b.width - a.width)) {
      try {
        const image = new URL(source.url, /^https?:\/\//u.test(url) ? url : undefined)
        if (['https:', 'http:'].includes(image.protocol) && !image.username && !image.password) return [image.href]
      } catch { /* Try the next published rendition. */ }
    }
    return []
  }))]
  const attributes = variant.attributes.filter(item => item.attributeName.trim() && item.optionLabel.trim())
  // Codes are merchant-defined. Only exact standard codes carry standard semantics;
  // all other entered specifications retain their original name and value.
  const standardProperties: Record<string, string> = {}
  for (const item of attributes) {
    if (['color', 'size', 'material', 'pattern'].includes(item.attributeCode)) standardProperties[item.attributeCode] = item.optionLabel
  }
  let availability: string | undefined
  if (variant.stockStatus === 'OUT_OF_STOCK') availability = 'https://schema.org/OutOfStock'
  else if (variant.stockStatus === 'IN_STOCK' || variant.stockStatus === 'LOW_STOCK') availability = 'https://schema.org/InStock'
  // Use the same moderated review data that is visible in the product page.
  const rated = reviews && Number.isSafeInteger(reviews.summary.count) && reviews.summary.count > 0 && reviews.summary.average !== null && Number.isFinite(reviews.summary.average) && reviews.summary.average >= 1 && reviews.summary.average <= 5 ? reviews : null
  const summary = boundedDescription(description, 1500, 1000)
  const sku = merchantSku(variant)
  return {
    '@context': 'https://schema.org', '@type': 'Product', '@id': `${url}#product`, name: product.name, url,
    ...standardProperties,
    ...(attributes.length ? { additionalProperty: attributes.map(item => ({ '@type': 'PropertyValue', propertyID: item.attributeCode, name: item.attributeName, value: item.optionLabel })) } : {}),
    ...(images.length ? { image: images } : {}),
    ...(summary ? { description: summary } : {}),
    // Store categories remain visible in breadcrumbs; Google currently flags the
    // Persian label as an invalid optional merchant category. Do not invent a GPC.
    ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
    ...(sku ? { sku } : {}),
    ...(rated ? {
      aggregateRating: { '@type': 'AggregateRating', ratingValue: rated.summary.average, ratingCount: rated.summary.count, reviewCount: rated.summary.count, bestRating: 5, worstRating: 1 },
      review: rated.items.filter(item => Number.isInteger(item.rating * 10) && item.rating >= 1 && item.rating <= 5 && item.authorName.trim() && item.authorName.length < 100 && item.authorName !== 'خریدار فروشگاه' && item.body.trim() && Number.isFinite(Date.parse(item.publishedAt))).slice(0, 5).map(item => ({
        '@type': 'Review', author: { '@type': 'Person', name: item.authorName }, datePublished: item.publishedAt.slice(0, 10),
        reviewRating: { '@type': 'Rating', ratingValue: item.rating, bestRating: 5, worstRating: 1 },
        ...(item.title ? { name: item.title } : {}), reviewBody: item.body,
      })),
    } : {}),
    offers: { '@type': 'Offer', url, price: variant.price.amount, priceCurrency: 'IRR', seller: { '@type': 'Organization', name: sellerName }, ...(availability ? { availability } : {}) },
  }
}

/**
 * Older imported products can have one real, customer-selectable size per SKU
 * without the merchandising axis flag. This is evidence for the SEO group,
 * not permission to mutate the catalog or its variant-generation rules.
 * Restrict the fallback to complete, unambiguous, single-property size choices.
 */
function legacySingleSizeAxis(variants: CatalogProduct['variants']) {
  if (!variants.every(variant => {
    const [size] = variant.attributes
    return variant.attributes.length === 1 && size.attributeCode === 'size' &&
      size.isVariantAxis === false && size.attributeName.trim() !== '' &&
      size.optionCode.trim() !== '' && size.optionLabel.trim() !== ''
  })) return []
  const sizes = variants.map(variant => variant.attributes[0])
  const labels = sizes.map(size => size.optionLabel.normalize('NFKC').replace(/\s+/gu, ' ').trim())
  if (new Set(labels).size !== variants.length) return []
  return [sizes[0]]
}

/** Single-page variant group: URLs select the same SKU the offer describes. */
export function productVariantGroup(product: CatalogProduct, url: string, description: string, sellerName = SITE_NAME, reviews: PublicReviewList | null = null) {
  const variants = product.variants
  if (variants.length < 2 || new Set(variants.map(item => item.sku)).size !== variants.length || new Set(variants.map(item => item.id)).size !== variants.length) return null
  const merchantSkus = variants.map(merchantSku)
  if (merchantSkus.some(sku => !sku) || new Set(merchantSkus).size !== variants.length) return null
  const explicitAxes = variants[0].attributes.filter(attribute => attribute.isVariantAxis && variants.every(variant => variant.attributes.some(item => item.isVariantAxis && item.attributeCode === attribute.attributeCode)))
  const axes = explicitAxes.length ? explicitAxes : legacySingleSizeAxis(variants)
  if (!axes.length) return null
  const signatures = variants.map(variant => JSON.stringify(axes.map(axis => variant.attributes.find(item => item.attributeCode === axis.attributeCode)?.optionCode)))
  if (new Set(signatures).size !== variants.length) return null
  // Each sellable variant needs a description of its own for merchant markup.
  // Reuse a short excerpt of the published product copy to avoid repeating a
  // long editorial page for every variant in the rendered HTML.
  const summary = boundedDescription(description, 1500, 1000)
  const excerpt = boundedDescription(summary, 320, 1)
  const children = variants.map(variant => {
    const schema = productStructuredData(product, variantUrl(url, variant.id), excerpt, variant, sellerName)
    if (!schema) return null
    const labels = variant.attributes
      .filter(item => explicitAxes.length ? item.isVariantAxis : item.attributeCode === 'size')
      .map(item => item.optionLabel)
    const label = variant.title || labels.join(' / ') || variant.sku
    // The brand is shared by the group. Repeating it on each variant causes
    // Google's merchant parser to report a duplicate brand on ProductGroup.
    const variantSchema = { ...schema }
    delete variantSchema.brand
    return { ...variantSchema, name: `${product.name} — ${label}` }
  })
  if (children.some(child => child === null)) return null
  const shared = productStructuredData(product, url, summary, undefined, sellerName, reviews)
  return {
    '@context': 'https://schema.org', '@type': 'ProductGroup', '@id': `${url}#product-group`,
    productGroupID: product.id, name: product.name, url,
    ...(summary ? { description: summary } : {}),
    ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
    ...(shared?.aggregateRating ? { aggregateRating: shared.aggregateRating, review: shared.review } : {}),
    variesBy: axes.map(axis => ['color', 'size', 'material', 'pattern'].includes(axis.attributeCode) ? `https://schema.org/${axis.attributeCode}` : axis.attributeName),
    hasVariant: children,
  }
}
