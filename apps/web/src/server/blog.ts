import 'server-only'
import { blogPresence } from './blog-presence'
import { cache } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import type { BlogPublicList, BlogPublicListResponse, BlogPublicPost, BlogPublicPostResponse } from '@iranyaragh/contracts'
import { apiOrigin, publicJson } from './catalog'
import { fetchLiveBlogPage } from './blog-discovery'
import { fixtureBlogList, fixtureBlogPost } from './blog-fixture'
import { decodedRouteSlug } from './policy'

function isolatedFixture() { return process.env.APP_ENVIRONMENT === 'test' && process.env.NEXT_PUBLIC_FIXTURE_CATALOG === 'true' }
/** Only live articles reach the storefront; drafts, scheduled and archived posts are 404 at the API. */
export const blogList = cache(async (page: number): Promise<BlogPublicList> => {
  if (isolatedFixture()) return fixtureBlogList(page)
  return (await publicJson<BlogPublicListResponse>(`/api/v1/blog/posts?page=${page}`)).data
})
export const blogPost = cache(async (slug: string): Promise<BlogPublicPost> => {
  const decodedSlug = decodedRouteSlug(slug)
  if (decodedSlug === null) notFound()
  const result = isolatedFixture() ? fixtureBlogPost(decodedSlug) : (await publicJson<BlogPublicPostResponse>(`/api/v1/blog/posts/${encodeURIComponent(decodedSlug)}`)).data
  // A renamed article answers with its new slug: one permanent hop, no chain.
  if (result.redirectSlug) permanentRedirect(`/blog/${encodeURIComponent(result.redirectSlug)}`)
  if (!result.post) notFound()
  return result.post
})
// React shares this result across the root layout and homepage during server rendering.
const loadFirstPage = cache(async (): Promise<BlogPublicList | null> => {
  if (isolatedFixture()) return fixtureBlogList(1)
  try { return await fetchLiveBlogPage(apiOrigin()) } catch { return null }
})

const navigation = blogPresence(loadFirstPage)

export const firstLiveBlogPage = cache(async () => {
  const page = await loadFirstPage()
  navigation.observe(page)
  return page
})

export const hasLiveBlog = navigation.read
