import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { homeHighlights } from './catalog'

describe('server homepage highlight projection', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  it('uses one bounded public no-store request, no cookie or media fetch', async () => {
    vi.stubEnv('APP_ENVIRONMENT', 'production')
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000')
    const highlights=[{id:'g',title:'آموزش',coverUrl:'/cover.webp',slides:[{id:'s',kind:'IMAGE',url:'/slide.webp',alt:'تصویر لولا'}]}]
    const fetcher=vi.fn(async()=>Response.json({data:{highlights}}))
    vi.stubGlobal('fetch',fetcher)
    expect(await homeHighlights()).toEqual(highlights)
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:4000/api/v1/catalog/homepage-highlights',expect.objectContaining({credentials:'omit',cache:'no-store',signal:expect.any(AbortSignal)}))
  })
  it('returns empty on unavailable or malformed optional feed', async()=>{
    vi.stubEnv('APP_ENVIRONMENT','production')
    const fetcher=vi.fn().mockRejectedValueOnce(new Error('optional feed unavailable')).mockResolvedValueOnce(Response.json({data:{highlights:null}}))
    vi.stubGlobal('fetch',fetcher)
    expect(await homeHighlights()).toEqual([])
    expect(await homeHighlights()).toEqual([])
  })
  it('does not request a feed in isolated fixtures', async()=>{
    vi.stubEnv('APP_ENVIRONMENT','test')
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_CATALOG','true')
    const fetcher=vi.fn()
    vi.stubGlobal('fetch',fetcher)
    expect(await homeHighlights()).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })
})
