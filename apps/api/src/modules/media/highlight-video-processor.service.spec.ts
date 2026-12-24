import { beforeAll,afterAll,describe,expect,it,vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { HighlightVideoProcessor } from './highlight-video-processor.service';
let folder:string; let source:Buffer;
beforeAll(async()=>{
 folder=await mkdtemp(join(tmpdir(),'iy-hl-worker-test-'));
 const name=join(folder,'sample.mp4');
 execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=320x480:r=25:d=1','-c:v','libx264','-pix_fmt','yuv420p',name],{timeout:12000});
 source=await readFile(name);
});
afterAll(async()=>{if(folder)await rm(folder,{recursive:true,force:true});});
function fixture(scan='CLEAN'){
 const row={id:'media-1',assetScope:'HIGHLIGHT',kind:'VIDEO',state:'UPLOADED',version:2,declaredBytes:BigInt(source.length),declaredMime:'video/mp4',objectKey:'quarantine/sample.mp4'};
 const tx={productMedia:{findUnique:vi.fn(async()=>row),findFirst:vi.fn(async()=>row),updateMany:vi.fn(async()=>({count:1}))},
 productMediaRendition:{deleteMany:vi.fn(),createMany:vi.fn(),findMany:vi.fn(async()=>[])}};
 const prisma={...tx,$transaction:vi.fn(async(callback:(tx:unknown)=>Promise<unknown>)=>callback(tx))};
 const storage={getObject:vi.fn(async()=>Readable.from([source])),putObject:vi.fn(async()=>undefined),deleteObject:vi.fn(async()=>undefined)};
 const scanner={scan:vi.fn(async()=>scan)};
 return {tx,storage,scanner,processor:new HighlightVideoProcessor(prisma as never,storage as never,scanner as never)};
}
describe('highlight video worker',()=>{
 it('processes genuine MP4 through scanner and emits only generated playback + poster, then commits READY',async()=>{
  const f=fixture();
  expect(await f.processor.process('media-1',true)).toBe(true);
  expect(f.scanner.scan).toHaveBeenCalledTimes(1);
  expect(f.storage.putObject).toHaveBeenCalledTimes(2);
  expect(f.storage.putObject).toHaveBeenCalledWith(expect.objectContaining({objectKey:expect.stringMatching(/renditions\/products\/storefront\/media-1\/v4\/video_playback\.mp4$/),contentType:'video/mp4'}));
  expect(f.storage.putObject).toHaveBeenCalledWith(expect.objectContaining({contentType:'image/jpeg'}));
  expect(f.tx.productMedia.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{id:'media-1',state:'PROCESSING',version:3},data:expect.objectContaining({state:'READY',durationMs:expect.any(Number),detectedMime:'video/mp4'})}));
  expect(f.tx.productMediaRendition.createMany).toHaveBeenCalledWith({data:expect.arrayContaining([expect.objectContaining({purpose:'VIDEO_PLAYBACK'}),expect.objectContaining({purpose:'THUMBNAIL'})])});
 },20000);
 it('never publishes infected video; final failure is recorded',async()=>{
  const f=fixture('INFECTED');
  await expect(f.processor.process('media-1',true)).rejects.toThrow('MEDIA_MALWARE_DETECTED');
  expect(f.storage.putObject).not.toHaveBeenCalled();
  expect(f.tx.productMediaRendition.createMany).not.toHaveBeenCalled();
  expect(f.tx.productMedia.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({data:expect.objectContaining({state:'FAILED',failureCode:'MEDIA_MALWARE_DETECTED'})}));
 });
 it('leaves ordinary product media alone',async()=>{
  const f=fixture();f.tx.productMedia.findUnique.mockResolvedValue({assetScope:'PRODUCT'} as never);
  expect(await f.processor.process('media-1',true)).toBe(false);
  expect(f.storage.getObject).not.toHaveBeenCalled();
 });
 it('ignores missing media and a stale processing claim',async()=>{
  const missing=fixture();missing.tx.productMedia.findUnique.mockResolvedValue(null as never);
  expect(await missing.processor.process('missing',true)).toBe(false);
  const absent=fixture();absent.tx.productMedia.findFirst.mockResolvedValue(null as never);
  expect(await absent.processor.process('media-1',true)).toBe(true);
  const claimed=fixture();claimed.tx.productMedia.updateMany.mockResolvedValueOnce({count:0});
  await claimed.processor.process('media-1',true);
  expect(claimed.storage.getObject).not.toHaveBeenCalled();
 });
 it('rejects mismatched object bytes and retries scanner outages without marking READY',async()=>{
  const f=fixture();f.storage.getObject.mockResolvedValueOnce(Readable.from([Buffer.from('bad')]));
  await expect(f.processor.process('media-1',true)).rejects.toThrow('MEDIA_TYPE_UNSUPPORTED');
  expect(f.scanner.scan).not.toHaveBeenCalled();
  const retry=fixture('UNAVAILABLE');
  await expect(retry.processor.process('media-1',false)).rejects.toThrow('MEDIA_SCANNER_UNAVAILABLE');
  expect(retry.tx.productMedia.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({data:{failureCode:'MEDIA_SCANNER_UNAVAILABLE'}}));
  expect(retry.storage.putObject).not.toHaveBeenCalled();
 });
 it('does not delete already-recorded renditions after an ambiguous write; deletes only unreferenced outputs',async()=>{
  const f=fixture();f.storage.putObject.mockRejectedValueOnce(new Error('storage outage'));
  const key='renditions/products/storefront/media-1/v4/video_playback.mp4';
  f.tx.productMediaRendition.findMany.mockResolvedValueOnce([{objectKey:key}] as never);
  await expect(f.processor.process('media-1',true)).rejects.toThrow('MEDIA_VIDEO_PROCESSING_FAILED');
  expect(f.storage.deleteObject).not.toHaveBeenCalled();
  const g=fixture();g.storage.putObject.mockRejectedValueOnce(new Error('storage outage'));
  await expect(g.processor.process('media-1',true)).rejects.toThrow('MEDIA_VIDEO_PROCESSING_FAILED');
  expect(g.storage.deleteObject).toHaveBeenCalledWith(key);
 });
 it('preserves uncertain objects when checking committed references fails',async()=>{
  const f=fixture();f.storage.putObject.mockRejectedValueOnce(new Error('storage outage'));f.tx.productMediaRendition.findMany.mockRejectedValueOnce(new Error('db outage'));
  await expect(f.processor.process('media-1',true)).rejects.toThrow('MEDIA_VIDEO_PROCESSING_FAILED');
  expect(f.storage.deleteObject).not.toHaveBeenCalled();
 });

});
