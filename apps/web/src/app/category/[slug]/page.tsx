import { notFound, permanentRedirect } from 'next/navigation'
import { categories, eligibility, publicJson } from '../../../server/catalog'
import { decodedRouteSlug, entityPath, validSlug } from '../../../server/policy'

export default async function LegacyCategory({ params }: { params: Promise<{ slug: string }> }) {
  const slug = decodedRouteSlug((await params).slug)
  if (slug === null) notFound()
  const published = await categories()
  let item = published.find(category => (category.slug === slug || category.id === slug) && category.productCount > 0)
  if (!item) {
    const alias = await publicJson<{ data: { slug: string } }>(`/api/v1/catalog/categories/aliases/${encodeURIComponent(slug)}`)
    if (!validSlug(alias.data.slug) || alias.data.slug === slug) notFound()
    item = published.find(category => category.slug === alias.data.slug && category.productCount > 0)
  }
  if (!item || !await eligibility('categories', item.slug)) notFound()
  permanentRedirect(entityPath('categories', item.slug))
}
