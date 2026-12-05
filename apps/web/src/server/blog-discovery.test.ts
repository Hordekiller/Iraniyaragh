import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchLiveBlogPage } from './blog-discovery'

afterEach(() => vi.unstubAllGlobals())

describe('server-side blog discovery', () => {
  it.each([
    ['network failure', () => Promise.reject(new Error('network failure'))],
    ['non-200 API response', () => Promise.resolve(new Response('down', { status: 503 }))],
    ['malformed JSON', () => Promise.resolve(new Response('<html>'))],
    ['malformed listing', () => Promise.resolve(Response.json({ data: { meta: { total: 1 }, items: [null] } }))],
  ])('hides discovery on %s', async (_label, respond) => {
    const fetch = vi.fn(respond)
    vi.stubGlobal('fetch', fetch)

    await expect(fetchLiveBlogPage('https://api.example.test')).resolves.toBeNull()
    expect(fetch).toHaveBeenLastCalledWith('https://api.example.test/api/v1/blog/posts?page=1', {
      credentials: 'omit', signal: expect.any(AbortSignal), next: { revalidate: 60 },
    })
  })
})
