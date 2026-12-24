import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HighlightPublicGroup, WebStoryPage } from '@iranyaragh/contracts'
import { renderWebStory } from './web-story'
import { GET } from '../app/stories/[id]/route'
import { publicJson } from './catalog'
vi.mock('./catalog',()=>({publicJson:vi.fn()}))
const origin='https://shop.example'
const photo=origin+'/media/products/story/photo.jpg'
const page=(id:string,caption:string):WebStoryPage=>({id,kind:'IMAGE',alt:'عکس آموزشی',caption,url:photo,width:750,height:1000})
const group=():HighlightPublicGroup=>({id:'lesson-1',title:'راهنمای لولا',coverUrl:photo,slides:[],webStory:{description:'راهنمای انتخاب',poster:{url:photo,width:750,height:1000},pages:[page('a','اندازه را بررسی کنید'),page('b','دستور سازنده را بخوانید'),{...page('c','مدل مناسب را انتخاب کنید'),href:'/products/hinge',ctaLabel:'مشاهده'}]}})
const req=(suffix='')=>new Request('https://untrusted.example/stories/lesson-1'+suffix)
const context=(id='lesson-1')=>({params:Promise.resolve({id})})
describe('standalone Web Story document',()=>{
  afterEach(()=>vi.unstubAllEnvs())
  it('renders a valid-shaped Persian RTL self-canonical AMP story with escaped data',()=>{
    const g=group();g.webStory!.pages[0]!.caption='آموزش <script>alert("x")</script>'
    const html=renderWebStory(g,origin,true,'ایرانی یراق')
    expect(html).toContain('<html amp lang="fa" dir="rtl">')
    expect(html).toContain('rel="canonical" href="https://shop.example/stories/lesson-1"')
    expect(html).toContain('publisher-logo-src="https://shop.example/brand/story-publisher.png"')
    expect(html).toContain('poster-portrait-src="'+photo+'"')
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(html).toContain('href="https://shop.example/products/hinge"')
    expect(html).not.toMatch(/gtag|\/\/_next\/|<script>alert/u)
    expect(html.match(/<amp-story-page /gu)).toHaveLength(3)
    const video=g.webStory!.pages[1]!
    g.webStory!.pages[1]={...video,kind:'VIDEO',url:origin+'/media/products/story/video.mp4',posterUrl:photo}
    expect(renderWebStory(g,origin,false,'ایرانی یراق')).toContain('<amp-video')
    expect(renderWebStory(g,origin,false,'ایرانی یراق')).toContain('content="noindex,nofollow"')
  })
  it('refuses malformed, unsafe or ineligible projections',()=>{
    const mutations:Array<(g:HighlightPublicGroup)=>void>=[
      g=>{g.id='../private'},g=>{g.title=''},g=>{delete g.webStory},g=>{g.webStory!.description=''},
      g=>{g.title='invalid'+String.fromCharCode(0)},g=>{g.webStory!.description='invalid'+String.fromCharCode(31)},
      g=>{g.webStory!.pages[1]!.caption='invalid'+String.fromCharCode(127)},
      g=>{g.webStory!.pages=[]},g=>{g.webStory!.pages[0]={...g.webStory!.pages[0]!,kind:'VIDEO',posterUrl:photo}},
      g=>{g.webStory!.pages[0]!.href='/products/other'},g=>{g.webStory!.poster.width=500},
      g=>{g.webStory!.poster.url='https://other.example/media/products/x.jpg'},g=>{g.webStory!.poster.url=photo+'?token=private'},
      g=>{g.webStory!.poster.url=origin+'/products/quarantine/x.jpg'},g=>{g.webStory!.pages[1]!.caption=g.webStory!.pages[0]!.caption},
      g=>{g.webStory!.pages[1]!.id=g.webStory!.pages[0]!.id},g=>{g.webStory!.pages[1]!.alt=''},
      g=>{g.webStory!.pages[0]!.caption='x'.repeat(180)},g=>{g.webStory!.pages[1]!.width=0},
      g=>{g.webStory!.pages[1]!.kind='UNKNOWN' as never},
    ]
    for(const mutate of mutations){const g=group();mutate(g);expect(()=>renderWebStory(g,origin,true,'ایرانی یراق')).toThrow()}
    expect(()=>renderWebStory(group(),'https://shop.example/path',true,'ایرانی یراق')).toThrow()
    expect(()=>renderWebStory(group(),origin,true,'')).toThrow()
    const bad=group();bad.webStory!.pages[2]!.href='//evil.example'
    expect(renderWebStory(bad,origin,true,'ایرانی یراق')).not.toContain('evil.example')
  })
  it('serves only the current eligible projection, sets no-store and blocks indexing outside production',async()=>{
    vi.stubEnv('PUBLIC_WEB_ORIGIN',origin);vi.stubEnv('APP_ENVIRONMENT','production')
    vi.mocked(publicJson).mockResolvedValue({data:{highlights:[group()]}})
    const res=await GET(req(),context())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('content-security-policy')).toContain("script-src https://cdn.ampproject.org")
    expect((await res.text())).not.toContain('untrusted.example')
    expect((await GET(req('?x=1'),context())).headers.get('location')).toBe(origin+'/stories/lesson-1')
    vi.stubEnv('APP_ENVIRONMENT','staging')
    expect((await GET(req(),context())).headers.get('x-robots-tag')).toBe('noindex, nofollow')
    vi.mocked(publicJson).mockResolvedValueOnce({data:{highlights:[]}})
    const expired=await GET(req(),context())
    expect(expired.status).toBe(404);expect(expired.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect((await GET(req(),context('../bad'))).status).toBe(404)
    vi.mocked(publicJson).mockRejectedValueOnce(new Error('API unavailable'))
    expect((await GET(req(),context())).status).toBe(503)
  })
})
