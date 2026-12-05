import type { BlogImage, BlogPublicList, BlogPublicListResponse, BlogPublicSummary } from '@iranyaragh/contracts'
import { validSlug } from './policy'

function validCover(cover: BlogImage): boolean {
  return typeof cover.url === 'string' && typeof cover.alt === 'string'
    && Number.isInteger(cover.width) && cover.width > 0 && Number.isInteger(cover.height) && cover.height > 0
}

function validSummary(post: BlogPublicSummary): boolean {
  return Boolean(post) && typeof post.slug === 'string' && validSlug(post.slug)
    && typeof post.title === 'string' && typeof post.excerpt === 'string'
    && (post.cover === null || Boolean(post.cover && validCover(post.cover)))
    && (post.cardCover === undefined || Boolean(post.cardCover && validCover(post.cardCover)))
}

export async function fetchLiveBlogPage(origin: string): Promise<BlogPublicList | null> {
  try {
    const response = await fetch(`${origin}/api/v1/blog/posts?page=1`, { credentials: 'omit', signal: AbortSignal.timeout(1_500), next: { revalidate: 60 } })
    if (!response.ok) return null
    const { data } = (await response.json()) as BlogPublicListResponse
    return Array.isArray(data?.items) && Number.isInteger(data?.meta?.total) && data.items.every(validSummary) ? data : null
  } catch { return null }
}
