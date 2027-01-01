import { expect, it, vi } from 'vitest'
vi.mock('./catalog', () => ({ apiOrigin: () => 'https://api.example.test' }))
import { blogList, blogPost, firstLiveBlogPage, hasLiveBlog } from './blog'

it('does not cache withdrawn homepage content behind the navigation flag', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'false')
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ data: { items: [], meta: { total: 1 } } }))
    .mockResolvedValueOnce(Response.json({ data: { items: [], meta: { total: 0 } } }))
  vi.stubGlobal('fetch', fetch)
  try {
    expect(await hasLiveBlog()).toBe(true)
    expect(await hasLiveBlog()).toBe(true)
    expect((await firstLiveBlogPage())?.meta.total).toBe(0)
    expect(await hasLiveBlog()).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs() }
})

it('keeps isolated fixture pages independent from the public navigation cache', async () => {
  vi.stubEnv('APP_ENVIRONMENT', 'test')
  vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'true')
  try {
    expect((await blogList(1)).items).toHaveLength(2)
    expect((await blogPost('sample-guide-one')).slug).toBe('sample-guide-one')
    expect((await firstLiveBlogPage())?.meta.total).toBe(2)
    await expect(blogPost('missing')).rejects.toThrow()
    await expect(blogPost('..')).rejects.toThrow()
  } finally { vi.unstubAllEnvs() }
})
