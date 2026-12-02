import { notFound, permanentRedirect } from 'next/navigation'
import { resolveCategory } from '../../../server/catalog'
import { entityPath } from '../../../server/policy'

export default async function LegacyCategory({ params }: { params: Promise<{ slug: string }> }) {
  const { item, indexable } = await resolveCategory((await params).slug)
  if (!indexable) notFound()
  permanentRedirect(entityPath('categories', item.slug))
}
