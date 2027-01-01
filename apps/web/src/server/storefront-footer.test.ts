import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs'
import { storefrontFooter } from './storefront-footer'
vi.mock('./catalog', () => ({ apiOrigin: () => 'https://api.example.test' }))
// SEO Contract sets fixture mode globally. Network-boundary tests explicitly
// leave that mode; the fixture test below opts back in.
beforeEach(() => { vi.stubEnv('APP_ENVIRONMENT', 'test'); vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'false') })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('cached public footer', () => {
  it('reads a bounded anonymous cached snapshot and preserves configuration', async () => {
    const config = defaultStorefrontFooter()
    config.quickLinks[0]!.enabled = false
    const fetch = vi.fn(async () => Response.json({ data: config }))
    vi.stubGlobal('fetch', fetch)
    expect(await storefrontFooter()).toEqual(config)
    expect(fetch).toHaveBeenCalledWith('https://api.example.test/api/v1/catalog/storefront-footer', {
      credentials: 'omit', next: { revalidate: 60 }, signal: expect.any(AbortSignal),
    })
  })
  it.each([() => Promise.reject(new Error('down')), () => Promise.resolve(new Response('down', { status: 503 })), () => Promise.resolve(Response.json({ data: { quickLinks: [] } }))])('falls back to safe pre-existing links without external links on failure', async response => {
    const fetch = vi.fn(response)
    vi.stubGlobal('fetch', fetch)
    expect(await storefrontFooter()).toEqual(defaultStorefrontFooter())
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('does not call the network in isolated fixture mode', async () => {
    vi.stubEnv('APP_ENVIRONMENT', 'test')
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG', 'true')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await storefrontFooter()).toEqual(defaultStorefrontFooter())
    expect(fetch).not.toHaveBeenCalled()
  })
})
