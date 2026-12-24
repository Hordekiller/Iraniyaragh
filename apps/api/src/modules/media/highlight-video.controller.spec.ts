import { describe,expect,it,vi } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { validate } from 'class-validator';
import { HighlightVideoController,HighlightVideoUploadDto } from './highlight-video.controller';
import { HIGHLIGHT_VIDEO_MAX_BYTES } from './highlight-video-codec';

function fixture(enabled:boolean, origin?:string){
  const prisma={productMedia:{findMany:vi.fn(),findFirst:vi.fn()}};
  const assets={upload:vi.fn(),archive:vi.fn()};const media={confirmUpload:vi.fn()};
  const config={get:vi.fn((key:string)=>key==='HIGHLIGHT_VIDEO_ENABLED'?enabled:origin)};
  return {prisma,assets,media,controller:new HighlightVideoController(prisma as never,assets as never,media as never,config as never)};
}
const input={originalFilename:'clip.mp4',declaredMime:'video/mp4' as const,bytes:5,altText:'نصب'};
const staff={userId:'staff'} as never;
const row=(id:string,state:string,renditions:object[]=[])=>({id,state,version:3,altText:'نصب',failureCode:null,durationMs:1000,renditions});

describe('highlight video API boundaries',()=>{
  it('returns only scoped metadata, selected off-page item, and an encoded READY JPEG poster',async()=>{
    const f=fixture(true,'https://media.example.test/products/');const ready=row('ready','READY',[{purpose:'VIDEO_PLAYBACK',format:'mp4',objectKey:'private-source'},{purpose:'THUMBNAIL',format:'webp',objectKey:'wrong-format'},{purpose:'THUMBNAIL',format:'jpeg',objectKey:'posters/example one.jpg'}]);
    f.prisma.productMedia.findMany.mockResolvedValue([ready,row('pending','UPLOADED',ready.renditions),row('without-poster','READY')]);
    f.prisma.productMedia.findFirst.mockResolvedValue(row('selected','FAILED'));
    const result=await f.controller.list({page:2,selectedId:'selected'});
    expect(f.prisma.productMedia.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{assetScope:'HIGHLIGHT',productId:null,state:{not:'ARCHIVED'}},skip:100,take:100}));
    expect(f.prisma.productMedia.findFirst).toHaveBeenCalledWith({where:{assetScope:'HIGHLIGHT',productId:null,state:{not:'ARCHIVED'},id:'selected'},include:{renditions:true}});
    expect(result.data.enabled).toBe(true);
    expect(result.data.items.map(x=>[x.id,x.posterUrl])).toEqual([['ready','https://media.example.test/products/posters/example%20one.jpg'],['pending',null],['without-poster',null],['selected',null]]);
    expect(JSON.stringify(result)).not.toContain('private-source');
  });
  it('omits duplicate selected media and missing out-of-scope selection',async()=>{
    const f=fixture(false);f.prisma.productMedia.findMany.mockImplementation(async()=>[row('ready','READY',[{purpose:'THUMBNAIL',format:'jpeg',objectKey:'poster.jpg'}])]);f.prisma.productMedia.findFirst.mockResolvedValue(null);
    expect((await f.controller.list({page:1})).data).toMatchObject({enabled:false,items:[{posterUrl:'http://localhost:9000/products/poster.jpg'}]});
    await f.controller.list({page:1,selectedId:'ready'});expect(f.prisma.productMedia.findFirst).not.toHaveBeenCalled();
    expect((await f.controller.list({page:1,selectedId:'missing'})).data.items).toHaveLength(1);
  });
  it('rejects disabled write actions but lets staff archive existing video by revision',()=>{
    const f=fixture(false);
    expect(()=>f.controller.upload(staff,'upload',input)).toThrow(ServiceUnavailableException);
    expect(()=>f.controller.confirm(staff,'confirm','v',{})).toThrow(ServiceUnavailableException);
    expect(f.assets.upload).not.toHaveBeenCalled();expect(f.media.confirmUpload).not.toHaveBeenCalled();
    f.controller.archive(staff,'archive','v',{expectedVersion:3});
    expect(f.assets.archive).toHaveBeenCalledWith('HIGHLIGHT','staff','archive','v',{expectedVersion:3});
  });
  it('forwards enabled mutations only to highlight scope with exact identities',()=>{
    const f=fixture(true);f.controller.upload(staff,'upload',input);expect(f.assets.upload).toHaveBeenCalledWith('HIGHLIGHT','staff','upload',input);
    f.controller.confirm(staff,'confirm','v',{});expect(f.media.confirmUpload).toHaveBeenCalledWith('staff','confirm',null,'v',{},{scope:'HIGHLIGHT'});
  });
  it('validates only MP4 and bounded byte counts',async()=>{
    expect(await validate(Object.assign(new HighlightVideoUploadDto(),input))).toEqual([]);
    const invalid=await validate(Object.assign(new HighlightVideoUploadDto(),{...input,declaredMime:'video/quicktime',bytes:HIGHLIGHT_VIDEO_MAX_BYTES+1}));
    expect(invalid.map(x=>x.property).sort()).toEqual(['bytes','declaredMime']);
  });
});
