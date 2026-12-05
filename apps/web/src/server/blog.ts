import 'server-only'
import { cache } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import type { BlogPublicList, BlogPublicListResponse, BlogPublicSummary, BlogImage, BlogPublicPost, BlogPublicPostResponse } from '@iranyaragh/contracts'
import { apiOrigin, publicJson } from './catalog'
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
function validCover(cover: BlogImage): boolean {
  return typeof cover.url === 'string' && typeof cover.alt === 'string'
    && Number.isInteger(cover.width) && cover.width > 0 && Number.isInteger(cover.height) && cover.height > 0
}

function validSummary(post: BlogPublicSummary): boolean {
  return Boolean(post) && typeof post.slug === 'string' && decodedRouteSlug(post.slug) !== null
    && typeof post.title === 'string' && typeof post.excerpt === 'string'
    && (post.cover === null || Boolean(post.cover && validCover(post.cover)))
    && (post.cardCover === undefined || Boolean(post.cardCover && validCover(post.cardCover)))
}

/** Shared by the root layout and home. An unavailable API affects only blog discovery. */
export const firstLiveBlogPage = cache(async (): Promise<BlogPublicList | null> => {
  if (isolatedFixture()) return fixtureBlogList(1)
  try {
    const response = await fetch(`${apiOrigin()}/api/v1/blog/posts?page=1`, { credentials: 'omit', signal: AbortSignal.timeout(1_500), next: { revalidate: 60 } })
    if (!response.ok) return null
    const { data } = (await response.json()) as BlogPublicListResponse
    return Array.isArray(data?.items) && Number.isInteger(data?.meta?.total) && data.items.every(validSummary) ? data : null
  } catch { return null }
})

export async function hasLiveBlog(): Promise<boolean> {
  return ((await firstLiveBlogPage())?.meta.total ?? 0) > 0
}
