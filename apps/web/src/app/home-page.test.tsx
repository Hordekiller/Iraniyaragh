import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
const fixtures=vi.hoisted(()=>({
  catalog:{categories:[],categoryCollections:[]},
  highlights:[{id:'g',title:'آموزش',coverUrl:'/cover.webp',slides:[]}],
  feed:vi.fn(),
}))
vi.mock('../server/catalog',()=>({homeCatalog:async()=>fixtures.catalog,homeBanners:async()=>[],homeHero:async()=>null,homeHighlights:fixtures.feed}))
vi.mock('../server/blog',()=>({firstLiveBlogPage:async()=>({items:[]})}))
vi.mock('../server/structured-data',()=>({JsonLd:()=>null,organizationJsonLd:()=>({}),websiteJsonLd:()=>({})}))
vi.mock('../server/seo-pages',()=>({pageMetadata:vi.fn()}))
import Page from './page'
import { HomeHighlightsFeed } from '../components/content/HomeHighlights'

describe('homepage server page',()=>{
  it('streams optional highlight data independently of required catalog',async()=>{
    fixtures.feed.mockResolvedValue(fixtures.highlights)
    const page=await Page()
    const home=(page.props.children as ReactElement[])[1] as ReactElement<{initialCatalog:unknown;highlightsSlot:ReactElement<{fallback:null;children:ReactElement}>}>
    expect(home.props.initialCatalog).toEqual(fixtures.catalog)
    expect(home.props.highlightsSlot.props.fallback).toBeNull()
    expect(fixtures.feed).not.toHaveBeenCalled()
    const slot=home.props.highlightsSlot.props.children
    const content=await (slot.type as ()=>Promise<ReactElement<{initialHighlights:unknown}>>)()
    expect(content.type).toBe(HomeHighlightsFeed)
    expect(content.props.initialHighlights).toEqual(fixtures.highlights)
  })
})
