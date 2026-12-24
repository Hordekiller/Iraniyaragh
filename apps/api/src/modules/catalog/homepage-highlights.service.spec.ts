import { describe, expect, it, vi } from 'vitest';
import type { HighlightGroupInput } from '@iranyaragh/contracts';
import { HomepageHighlightsService, highlightIsLive, validateHighlightGroups } from './homepage-highlights.service';
const group = (over:Partial<HighlightGroupInput>={}):HighlightGroupInput => ({id:'g',title:' آموزش ',coverMediaId:'c',enabled:true,publishAt:null,unpublishAt:null,slides:[{id:'s',mediaId:'m',kind:'IMAGE',alt:' نصب لولا ',caption:null,href:'/products/hinge',ctaLabel:'مشاهده'}],...over});
const input=(groups:HighlightGroupInput[]=[group()])=>({expectedVersion:0,groups});
describe('highlight settings validation',()=>{
  it('normalizes title, slide text and timezone',()=>{
    const [g]=validateHighlightGroups(input([group({publishAt:'2026-12-23T12:30:00+03:30'})]));
    expect(g).toMatchObject({title:'آموزش',publishAt:'2026-12-23T09:00:00.000Z',slides:[{alt:'نصب لولا'}]});
  });
  it.each(['//evil.test','https://evil.test','/products/../login','/products/%2f%2fevil.test','/products/item?redirect=evil'])('rejects unsafe CTA %s',href=>{
    const g=group(); g.slides[0]!.href=href; expect(()=>validateHighlightGroups(input([g]))).toThrow();
  });
  it('rejects duplicate group or slide ids, empty groups, inverted or missing-zone dates',()=>{
    expect(()=>validateHighlightGroups(input([group(),group()]))).toThrow();
    expect(()=>validateHighlightGroups(input([group(),group({id:'g2'})]))).toThrow();
    expect(()=>validateHighlightGroups(input([group({slides:[]})]))).toThrow();
    expect(()=>validateHighlightGroups(input([group({publishAt:'2026-12-23T12:30:00'})]))).toThrow();
    expect(()=>validateHighlightGroups(input([group({publishAt:'2026-12-24T00:00:00Z',unpublishAt:'2026-12-23T00:00:00Z'})]))).toThrow();
  });
  it('only live from inclusive start until exclusive expiry',()=>{
    const g=group({publishAt:'2026-12-23T12:00:00Z',unpublishAt:'2026-12-24T12:00:00Z'});
    expect(highlightIsLive(g,new Date(g.publishAt!))).toBe(true);
    expect(highlightIsLive(g,new Date(g.unpublishAt!))).toBe(false);
    expect(highlightIsLive({...g,enabled:false},new Date(g.publishAt!))).toBe(false);
  });
});
function setup(stored:HighlightGroupInput[]|null=null, missing:string[]=[], videoEnabled=false){
  const row=stored?{version:1,groups:stored}:null;
  const tx={
    $executeRaw:vi.fn(),
    homepageHighlightConfig:{findUnique:vi.fn(async()=>row),upsert:vi.fn()},
    homepageHighlightCommand:{findUnique:vi.fn(async()=>null),create:vi.fn()},
    homepageHighlightMediaReference:{deleteMany:vi.fn(),createMany:vi.fn()},
    product:{findMany:vi.fn(async()=>[{slug:'hinge'}])},
    category:{findMany:vi.fn(async()=>[])},
    blogPost:{findMany:vi.fn(async()=>[])},
    productMedia:{findMany:vi.fn(async({where}:{where:{id:{in:string[]};kind?:string}})=>where.id.in.filter(id=>!missing.includes(id)).map(id=>({id,renditions:where.kind==='VIDEO'?[{purpose:'VIDEO_PLAYBACK',format:'mp4',objectKey:'r/'+id+'.mp4',width:320,height:480},{purpose:'THUMBNAIL',format:'jpeg',objectKey:'r/'+id+'.jpg',width:320,height:480}]:[{purpose:'THUMBNAIL',format:'webp',objectKey:'r/'+id+'-cover.webp',width:160,height:120},{purpose:'DETAIL_MD',format:'webp',objectKey:'r/'+id+'.webp',width:1200,height:900}]})))},
  };
  const prisma={...tx,$transaction:vi.fn(async(fn:(tx:unknown)=>Promise<unknown>)=>fn(tx))};
  const audit={record:vi.fn()};
  return {tx,audit,service:new HomepageHighlightsService(prisma as never,audit as never,{get:(key:string)=>key==='HIGHLIGHT_VIDEO_ENABLED'?videoEnabled:'/media'} as never)};
}
describe('homepage highlights persistence and projection',()=>{
  it('starts empty without loading media',async()=>{
    const {service,tx}=setup();expect(await service.readPublic()).toEqual({highlights:[]});expect(tx.productMedia.findMany).not.toHaveBeenCalled();expect(tx.product.findMany).not.toHaveBeenCalled();expect(tx.category.findMany).not.toHaveBeenCalled();expect(tx.blogPost.findMany).not.toHaveBeenCalled();
  });
  it('only projects live groups with all READY images, no storage originals or IDs',async()=>{
    const {service,tx}=setup([group(),group({id:'off',enabled:false,slides:[{...group().slides[0]!,id:'other'}]})]);
    const data=await service.readPublic();
    expect(data.highlights).toEqual([{id:'g',title:'آموزش',coverUrl:'/media/r/c-cover.webp',slides:[{id:'s',kind:'IMAGE',url:'/media/r/m.webp',alt:'نصب لولا',href:'/products/hinge',ctaLabel:'مشاهده'}]}]);
    expect(tx.productMedia.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({assetScope:'STOREFRONT',kind:'IMAGE',state:'READY',productId:null})}));
    expect((await setup([group()],['m']).service.readPublic()).highlights).toEqual([]);
  });
  it('omits missing, unpublished or stale CTA paths without hiding valid media',async()=>{
    const {service,tx}=setup([group()]);
    tx.product.findMany.mockResolvedValueOnce([]);
    const slide=(await service.readPublic()).highlights[0]!.slides[0]!;
    expect(slide).not.toHaveProperty('href');
    expect(slide).not.toHaveProperty('ctaLabel');
    expect(tx.product.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({status:'ACTIVE',slug:{in:['hinge']}})}));
  });
  it('checks current category and scheduled publication time for blog links',async()=>{
    const g=group();g.slides[0]!.href='/categories/cabinet';
    g.slides.push({...g.slides[0]!,id:'s2',href:'/blog/guide'});
    const {service,tx}=setup([g]); const now=new Date('2026-12-24T00:00:00Z');
    tx.category.findMany.mockResolvedValueOnce([{slug:'cabinet'}] as never);
    tx.blogPost.findMany.mockResolvedValueOnce([{slug:'guide'}] as never);
    expect((await service.readPublic(now)).highlights[0]!.slides.map(s=>s.href)).toEqual(['/categories/cabinet','/blog/guide']);
    expect(tx.blogPost.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({status:'PUBLISHED',publishedAt:{lte:now}})}));
  });
  it('updates media references atomically under lock, audits and records retry',async()=>{
    const {service,tx,audit}=setup();
    expect((await service.update('u','r',input(),'k')).version).toBe(1);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.homepageHighlightMediaReference.createMany).toHaveBeenCalledWith({data:[{configId:'storefront',mediaId:'c'},{configId:'storefront',mediaId:'m'}]});
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({action:'storefront.homepage_highlights.updated'}),tx);
    expect(tx.homepageHighlightCommand.create).toHaveBeenCalledTimes(1);
  });
  it('rejects media without READY rendition, stale edits, and unprocessed video',async()=>{
    await expect(setup(null,['m']).service.update('u','r',input(),'k')).rejects.toMatchObject({status:400});
    await expect(setup([group()]).service.update('u','r',input(),'k')).rejects.toMatchObject({status:409});
    const g=group();g.slides[0]!.kind='VIDEO';
    const {service,tx}=setup(null,['m']);await expect(service.update('u','r',input([g]),'k')).rejects.toMatchObject({status:400});
    expect(tx.homepageHighlightConfig.upsert).not.toHaveBeenCalled();
  });
  it('publishes only processed video and its poster when explicitly enabled',async()=>{
    const g=group();g.slides[0]!.kind='VIDEO';
    const {service,tx}=setup([g],[],true);
    expect((await service.readPublic()).highlights[0]!.slides[0]).toMatchObject({kind:'VIDEO',url:'/media/r/m.mp4',posterUrl:'/media/r/m.jpg'});
    expect(tx.productMedia.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({assetScope:'HIGHLIGHT',state:'READY',durationMs:{gt:0,lte:30000}})}));
    expect((await setup([g]).service.readPublic()).highlights).toEqual([]);
    // An incident toggle may hide videos, but staff can still disable/remove an existing group safely.
    expect((await setup([g]).service.update('u','r',{expectedVersion:1,groups:[{...g,enabled:false}]},'k')).groups[0]!.enabled).toBe(false);
    expect((await setup(null,[],true).service.update('u','r',input([g]),'k')).version).toBe(1);
  });
  it('replays identical retry without rewriting media references and refuses mismatched retry',async()=>{
    const {service,tx}=setup();await service.update('u','r',input(),'k');
    const command=(tx.homepageHighlightCommand.create.mock.calls as unknown as [{data:{payloadHash:string;response:unknown}}][])[0]![0].data;
    tx.homepageHighlightCommand.findUnique.mockResolvedValue(command as never);
    await expect(service.update('u','r',input(),'k')).resolves.toEqual(command.response);
    await expect(service.update('u','r',input([group({title:'جدید'})]),'k')).rejects.toMatchObject({status:409});
    expect(tx.homepageHighlightConfig.upsert).toHaveBeenCalledTimes(1);
  });
});
