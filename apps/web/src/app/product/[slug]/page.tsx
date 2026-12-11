import { productForRoute } from '../../../server/catalog'
import type { SearchParams } from '../../../server/policy'

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> }

/** Resolve legacy IDs and slugs before redirecting, avoiding an ID-to-slug chain. */
export default async function LegacyProduct({ params, searchParams }: Props) {
  await productForRoute((await params).slug, await searchParams, true)
  return null
}
