import type { HighlightPublicGroup, WebStoryMedia, WebStoryPage } from '@iranyaragh/contracts'

const ID=/^[A-Za-z0-9_-]{1,64}$/u
const CTA=/^\/(?:products|categories|blog)\/[a-zA-Z0-9_-]{1,180}$/u
const escape=(value:string)=>value.replace(/[&<>"']/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&Array.from(value).every(character=>{const code=character.charCodeAt(0);return code>=32&&code!==127})
export const validStoryId=(value:string)=>ID.test(value)

function mediaUrl(value:string,origin:string) {
  const url=new URL(value)
  if(url.origin!==origin||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||!url.pathname.startsWith('/media/products/'))throw Error('Invalid story asset URL')
  return escape(url.href)
}
function dimensions(asset:WebStoryMedia,poster=false) {
  if(!Number.isSafeInteger(asset.width)||!Number.isSafeInteger(asset.height)||asset.width<640||asset.height<853||asset.width/asset.height<0.45||asset.width/asset.height>1||(poster&&Math.abs(asset.width/asset.height-.75)>.01))throw Error('Invalid story asset dimensions')
  return `width="${asset.width}" height="${asset.height}"`
}
const boilerplate='<style amp-boilerplate>body{-webkit-animation:-amp-start 8s steps(1,end) 0s 1 normal both;-moz-animation:-amp-start 8s steps(1,end) 0s 1 normal both;-ms-animation:-amp-start 8s steps(1,end) 0s 1 normal both;animation:-amp-start 8s steps(1,end) 0s 1 normal both}@-webkit-keyframes -amp-start{from{visibility:hidden}to{visibility:visible}}@-moz-keyframes -amp-start{from{visibility:hidden}to{visibility:visible}}@-ms-keyframes -amp-start{from{visibility:hidden}to{visibility:visible}}@-o-keyframes -amp-start{from{visibility:hidden}to{visibility:visible}}@keyframes -amp-start{from{visibility:hidden}to{visibility:visible}}</style><noscript><style amp-boilerplate>body{-webkit-animation:none;-moz-animation:none;-ms-animation:none;animation:none}</style></noscript>'
const css='amp-story{font-family:Tahoma,Arial,sans-serif;color:white}amp-story-grid-layer.copy{direction:rtl;text-align:right;background:linear-gradient(transparent,rgba(16,24,39,.96));padding:24px;align-content:end}h1{font-size:26px;line-height:1.5}p{font-size:20px;line-height:1.6}a{color:white;text-decoration:underline}'
const publicLogo='/brand/story-publisher.png'

/** Render only an eligible projection. No Next/analytics scripts, cookies, or application runtime. */
export function renderWebStory(group:HighlightPublicGroup, origin:string, indexable:boolean, publisherName:string):string {
  const story=group.webStory
  if(!text(publisherName,80)||!validStoryId(group.id)||!text(group.title,40)||!story||!text(story.description,160)||!Array.isArray(story.pages)||story.pages.length<3||story.pages.length>8||story.pages[0]?.kind!=='IMAGE'||story.pages.filter(p=>p.href).length>1)throw Error('Invalid Web Story')
  if(new URL(origin).origin!==origin||!['https:','http:'].includes(new URL(origin).protocol))throw Error('Invalid origin')
  const canonical=escape(origin+'/stories/'+group.id)
  const title=escape(group.title),description=escape(story.description)
  const poster=mediaUrl(story.poster.url,origin); dimensions(story.poster,true)
  const logo=escape(origin+publicLogo), publisher=escape(publisherName)
  const ids=new Set<string>(),captions=new Set<string>()
  const pages=story.pages.map((page:WebStoryPage,index)=>{
    if(!validStoryId(page.id)||ids.has(page.id)||!text(page.alt,200)||!text(page.caption,180)||captions.has(page.caption)||(index===0&&group.title.length+page.caption.length>180))throw Error('Invalid story page')
    ids.add(page.id);captions.add(page.caption)
    const asset=mediaUrl(page.url,origin), size=dimensions(page), alt=escape(page.alt)
    let media:string
    if(page.kind==='IMAGE')media=`<amp-img src="${asset}" ${size} layout="responsive" alt="${alt}"></amp-img>`
    else if(page.kind==='VIDEO')media=`<amp-video src="${asset}" ${size} layout="responsive" poster="${mediaUrl(page.posterUrl,origin)}" autoplay muted aria-label="${alt}"></amp-video>`
    else throw Error('Invalid story page kind')
    const link=page.href&&CTA.test(page.href)&&text(page.ctaLabel,40)?`<a href="${escape(origin+page.href)}">${escape(page.ctaLabel)}</a>`:''
    return `<amp-story-page id="p${index+1}"><amp-story-grid-layer template="fill">${media}</amp-story-grid-layer><amp-story-grid-layer template="vertical" class="copy">${index===0?`<h1>${title}</h1>`:''}<p>${escape(page.caption)}</p>${link}</amp-story-grid-layer></amp-story-page>`
  }).join('')
  const videoScript=story.pages.some(p=>p.kind==='VIDEO')?'<script async custom-element="amp-video" src="https://cdn.ampproject.org/v0/amp-video-0.1.js"></script>':''
  return `<!doctype html><html amp lang="fa" dir="rtl"><head><meta charset="utf-8"><script async src="https://cdn.ampproject.org/v0.js"></script><script async custom-element="amp-story" src="https://cdn.ampproject.org/v0/amp-story-1.0.js"></script>${videoScript}<title>${title} | ${publisher}</title><link rel="canonical" href="${canonical}"><meta name="viewport" content="width=device-width,minimum-scale=1,initial-scale=1"><meta name="description" content="${description}"><meta name="robots" content="${indexable?'index,follow':'noindex,nofollow'}"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:image" content="${poster}"><meta property="og:url" content="${canonical}">${boilerplate}<style amp-custom>${css}</style></head><body><amp-story standalone title="${title}" publisher="${publisher}" publisher-logo-src="${logo}" poster-portrait-src="${poster}" supports-landscape>${pages}</amp-story></body></html>`
}
