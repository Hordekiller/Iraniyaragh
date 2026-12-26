import type { HomepageHighlightsPublicResponse } from '@iranyaragh/contracts'
import { publicJson } from '../../../server/catalog'
import { isProductionDiscovery, publicOrigin, STORE_NAME } from '../../../server/policy'
import { renderWebStory, validStoryId } from '../../../server/web-story'

const noCache={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
const errorPage=(status:number)=>new Response(status===404?'Not found':'Story unavailable',{status,headers:{...noCache,'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex, nofollow'}})
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  const {id}=await params
  if(!validStoryId(id))return errorPage(404)
  try{
    const origin=publicOrigin()
    const {data}=await publicJson<HomepageHighlightsPublicResponse>('/api/v1/catalog/homepage-highlights')
    const story=data.highlights.find(g=>g.id===id&&g.webStory)
    if(!story)return errorPage(404)
    if(new URL(request.url).search)return new Response(null,{status:308,headers:{...noCache,Location:origin+'/stories/'+id,'X-Robots-Tag':'noindex, follow'}})
    const indexable=isProductionDiscovery()
    const html=renderWebStory(story,origin,indexable,STORE_NAME)
    return new Response(html,{headers:{...noCache,'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; script-src https://cdn.ampproject.org; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self' https://cdn.ampproject.org; font-src 'self' data:; worker-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
      ...(!indexable?{'X-Robots-Tag':'noindex, nofollow'}:{})}})
  }catch { return errorPage(503) }
}
