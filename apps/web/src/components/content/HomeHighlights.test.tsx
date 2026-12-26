import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HomeHighlights, type HomeHighlight } from './HomeHighlights'

const groups: HomeHighlight[] = [
  {id: 'a', title: 'آموزش', coverUrl: '/images/a.webp', slides: [
    {id:'1', kind:'IMAGE', url:'/images/photo.webp', alt:'نصب لولا', href:'/products/hinge', ctaLabel:'مشاهده محصول'},
    {id:'2', kind:'VIDEO', url:'/media/video.mp4', posterUrl:'/images/poster.webp', alt:'ویدیوی نصب'},
  ]},
  {id: 'b', title: 'تازه‌ها', coverUrl: '/images/b.webp', slides: [
    {id:'3', kind:'IMAGE', url:'/images/other.webp', alt:'ریل کشو', href:'//unsafe.test', ctaLabel:'لینک نامعتبر'},
  ]},
]

describe('HomeHighlights', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {configurable:true,value:function(this: HTMLDialogElement){this.setAttribute('open','')}})
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {configurable:true,value:function(this: HTMLDialogElement){this.removeAttribute('open')}})
  })
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
  it('renders nothing without published nonempty groups', () => {
    const {container}=render(<HomeHighlights highlights={[{...groups[0],slides:[]}]} />)
    expect(container).toBeEmptyDOMElement()
  })
  it('loads only covers before opening and video only when its slide opens', () => {
    const {container}=render(<HomeHighlights highlights={groups} />)
    expect(container.querySelector('video')).toBeNull()
    expect(screen.getByRole('link',{name:'آموزش: مشاهده محصول'})).toHaveAttribute('href','/products/hinge')
    expect(container.querySelector('a[href="//unsafe.test"]')).toBeNull()
    expect(screen.queryByAltText('نصب لولا')).toBeNull()
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    expect(screen.getByAltText('نصب لولا')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('link',{name:'مشاهده محصول'})).toHaveAttribute('href','/products/hinge')
    fireEvent.click(screen.getByRole('button',{name:'بعدی'}))
    expect(container.querySelector('video')).toHaveAttribute('preload','none')
    expect(container.querySelector('video')).not.toHaveAttribute('autoplay')
    fireEvent.ended(container.querySelector('video')!)
    expect(screen.getByAltText('ریل کشو')).toBeInTheDocument()
    expect(screen.queryByRole('link',{name:'لینک نامعتبر'})).toBeNull()
  })
  it('renders only deduplicated current-route CTA links, never hidden or unsafe links',()=>{
    const invalid=['javascript:alert(1)','/products/../login','/products/item?variant=x','/products/white space','/products/evil\\path','/admin/login']
    const sample=[{...groups[0],slides:[...groups[0].slides,{...groups[0].slides[0],id:'same'},...invalid.map((href,i)=>({...groups[0].slides[0],id:'bad-'+i,href,ctaLabel:'بد'}))]}]
    render(<HomeHighlights highlights={sample}/>)
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link',{name:'آموزش: مشاهده محصول'})).toHaveAttribute('href','/products/hinge')
  })
  it('discovers only eligible editorial story IDs with ordinary links and no video prefetch',()=>{
    const g={...groups[0],webStory:{description:'راهنما',poster:{url:'/poster.jpg',width:750,height:1000},pages:[]}}
    const {container}=render(<HomeHighlights highlights={[g,{...groups[1],id:'../unsafe',webStory:g.webStory}]}/>)
    expect(screen.getByRole('link',{name:'داستان آموزشی: آموزش'})).toHaveAttribute('href','/stories/a')
    expect(container.querySelector('a[href*="unsafe"]')).toBeNull()
    expect(container.querySelector('video')).toBeNull()
  })
  it('pauses images and restores focus and scrolling on close', () => {
    vi.useFakeTimers()
    render(<HomeHighlights highlights={groups}/>)
    const button=screen.getByRole('button',{name:'آموزش'})
    fireEvent.click(button)
    fireEvent.load(screen.getByAltText('نصب لولا'))
    expect(document.body.style.overflow).toBe('hidden')
    fireEvent.click(screen.getByRole('button',{name:'توقف نمایش'}))
    act(()=>vi.advanceTimersByTime(12000))
    expect(screen.getByAltText('نصب لولا')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'ادامه نمایش'}))
    act(()=>vi.advanceTimersByTime(6000))
    expect(screen.getByLabelText('ویدیوی نصب')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'بستن هایلایت'}))
    expect(button).toHaveFocus()
    expect(document.body.style.overflow).not.toBe('hidden')
  })
  it('starts only when visible and preserves elapsed time through hidden and paused states', () => {
    vi.useFakeTimers()
    let hidden = true
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    const {container}=render(<HomeHighlights highlights={groups}/>)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    fireEvent.load(screen.getByAltText('نصب لولا'))
    act(()=>vi.advanceTimersByTime(9000))
    expect(screen.getByAltText('نصب لولا')).toBeInTheDocument()
    const progress=container.querySelector('[aria-label="اسلاید 1 از 2"] span span') as HTMLElement
    expect(progress.style.transform).toBe('scaleX(0)')
    hidden=false
    fireEvent(document,new Event('visibilitychange'))
    act(()=>vi.advanceTimersByTime(2000))
    expect(Number(progress.style.transform.match(/scaleX\((.+)\)/)?.[1])).toBeCloseTo(1/3)
    hidden=true
    fireEvent(document,new Event('visibilitychange'))
    act(()=>vi.advanceTimersByTime(9000))
    expect(screen.getByAltText('نصب لولا')).toBeInTheDocument()
    hidden=false
    fireEvent(document,new Event('visibilitychange'))
    act(()=>vi.advanceTimersByTime(1000))
    fireEvent.click(screen.getByRole('button',{name:'توقف نمایش'}))
    expect(Number(progress.style.transform.match(/scaleX\((.+)\)/)?.[1])).toBeCloseTo(0.5)
    act(()=>vi.advanceTimersByTime(9000))
    fireEvent.click(screen.getByRole('button',{name:'ادامه نمایش'}))
    act(()=>vi.advanceTimersByTime(2999))
    expect(screen.getByAltText('نصب لولا')).toBeInTheDocument()
    act(()=>vi.advanceTimersByTime(1))
    expect(screen.getByLabelText('ویدیوی نصب')).toBeInTheDocument()
  })
  it('uses native video playback time for the active progress bar', () => {
    const {container}=render(<HomeHighlights highlights={groups}/>)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    fireEvent.click(screen.getByRole('button',{name:'بعدی'}))
    const media=container.querySelector('video')!
    Object.defineProperty(media,'duration',{value:10})
    Object.defineProperty(media,'currentTime',{value:4})
    fireEvent.timeUpdate(media)
    const progress=container.querySelectorAll('[aria-label="اسلاید 2 از 2"] span span')[1] as HTMLElement
    expect(progress.style.transform).toBe('scaleX(0.4)')
  })
  it('does not advance a slow-loading photo until it has actually loaded', () => {
    vi.useFakeTimers()
    render(<HomeHighlights highlights={groups}/>)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    const photo=screen.getByAltText('نصب لولا')
    act(()=>vi.advanceTimersByTime(9000))
    expect(photo).toBeInTheDocument()
    fireEvent.load(photo)
    act(()=>vi.advanceTimersByTime(5999))
    expect(photo).toBeInTheDocument()
    act(()=>vi.advanceTimersByTime(1))
    expect(screen.getByLabelText('ویدیوی نصب')).toBeInTheDocument()
  })
  it('ignores load events from an earlier slide and accepts an already cached photo', () => {
    vi.useFakeTimers()
    const {container}=render(<HomeHighlights highlights={groups}/>)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    const old=screen.getByAltText('نصب لولا')
    fireEvent.click(screen.getByRole('button',{name:'بعدی'}))
    fireEvent.ended(container.querySelector('video')!)
    const next=screen.getByAltText('ریل کشو')
    fireEvent.load(old)
    act(()=>vi.advanceTimersByTime(9000))
    expect(next).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'بستن هایلایت'}))
    vi.spyOn(HTMLImageElement.prototype,'complete','get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype,'naturalWidth','get').mockReturnValue(100)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    act(()=>vi.advanceTimersByTime(6000))
    expect(screen.getByLabelText('ویدیوی نصب')).toBeInTheDocument()
  })
  it('handles a media failure without loading any fallback content', () => {
    render(<HomeHighlights highlights={groups}/>)
    fireEvent.click(screen.getByRole('button',{name:'آموزش'}))
    fireEvent.error(screen.getByAltText('نصب لولا'))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button',{name:'بعدی'}))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
