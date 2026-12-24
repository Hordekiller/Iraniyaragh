import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareHighlightVideo, validateHighlightVideoInfo } from './highlight-video-codec';
const stream={codec_type:'video',codec_name:'h264',pix_fmt:'yuv420p',width:480,height:640,avg_frame_rate:'25/1',duration:'2.0',disposition:{attached_pic:0}};
describe('highlight MP4 validation',()=>{
 it('accepts bounded browser compatible format',()=>expect(validateHighlightVideoInfo({streams:[stream],format:{duration:'2.0'}})).toEqual({width:480,height:640,durationMs:2000,hasAudio:false}));
 it.each([{codec_name:'hevc'},{width:3000},{duration:'31'},{avg_frame_rate:'60/1'},{avg_frame_rate:'0/0'},{pix_fmt:'yuv444p'},{disposition:{attached_pic:1}}])('rejects unsupported media %j',v=>expect(()=>validateHighlightVideoInfo({streams:[{...stream,...v}],format:{duration:'2.0'}})).toThrow());
 it('rejects metadata streams and excessive duration',()=>{
 expect(()=>validateHighlightVideoInfo({streams:[stream,{codec_type:'data'}],format:{duration:'2.0'}})).toThrow();
 expect(()=>validateHighlightVideoInfo({streams:[stream],format:{duration:'31'}})).toThrow();
 });
 it('rejects corrupt MP4',async()=>expect(prepareHighlightVideo(Buffer.from('not-an-mp4'))).rejects.toThrow('MEDIA_VIDEO_PROCESSING_FAILED'));
 it('remuxes genuine short H264 MP4 and extracts a bounded JPEG poster',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'iy-video-test-'));
  try{
   const p=join(dir,'source.mp4');
   execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=320x480:r=25:d=1','-c:v','libx264','-pix_fmt','yuv420p',p],{timeout:12000});
   const r=await prepareHighlightVideo(await readFile(p));
   expect(r.info).toMatchObject({width:320,height:480,hasAudio:false});
   expect(r.info.durationMs).toBeGreaterThan(0);expect(r.video.length).toBeGreaterThan(100);expect(r.poster.subarray(0,2).toString('hex')).toBe('ffd8');
  }finally{await rm(dir,{recursive:true,force:true});}
 },20000);
});
