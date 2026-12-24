import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const HIGHLIGHT_VIDEO_MAX_BYTES=20*1024*1024;
const MAX_DURATION=30;
function bad(){return new Error('MEDIA_VIDEO_UNSUPPORTED');}
type VideoInfo={width:number;height:number;durationMs:number;hasAudio:boolean};
export function validateHighlightVideoInfo(raw:unknown):VideoInfo {
  if (!raw || typeof raw !== 'object') throw bad();
  const {streams,format}=raw as {streams?:unknown[];format?:{duration?:string}};
  if (!Array.isArray(streams) || streams.length<1 || streams.length>2) throw bad();
  const v=streams.filter(s=>(s as {codec_type?:string})?.codec_type==='video');
  const a=streams.filter(s=>(s as {codec_type?:string})?.codec_type==='audio');
  if(v.length!==1 || a.length>1 || v.length+a.length!==streams.length)throw bad();
  const video=v[0] as {codec_name?:string;pix_fmt?:string;width?:number;height?:number;avg_frame_rate?:string;duration?:string;disposition?:{attached_pic?:number}};
  const audio=a[0] as {codec_name?:string;channels?:number;duration?:string}|undefined;
  const w=video.width??0,h=video.height??0;
  const duration=Number(format?.duration);
  const videoDuration=Number(video.duration);
  const audioDuration=audio?Number(audio.duration):0;
  const rate=String(video.avg_frame_rate).split('/');
  const [num,den]=rate.map(Number);
  if(video.codec_name!=='h264'||video.pix_fmt!=='yuv420p'||video.disposition?.attached_pic===1||
    !Number.isInteger(w)||!Number.isInteger(h)||Math.max(w,h)>1920||Math.min(w,h)>1080||Math.min(w,h)<16||
    !Number.isFinite(duration)||duration<=0||duration>MAX_DURATION||!Number.isFinite(videoDuration)||videoDuration<=0||videoDuration>MAX_DURATION||
    rate.length!==2||!Number.isSafeInteger(num)||!Number.isSafeInteger(den)||(num??0)<=0||(den??0)<=0||(num??0)/(den??1)>30||
    (audio&&(audio.codec_name!=='aac'||!Number.isInteger(audio.channels)||(audio.channels??0)<1||(audio.channels??0)>2||!Number.isFinite(audioDuration)||audioDuration<=0||audioDuration>MAX_DURATION))) throw bad();
  return {width:w,height:h,durationMs:Math.ceil(Math.max(duration,videoDuration,audioDuration)*1000),hasAudio:Boolean(audio)};
}

async function probe(file:string):Promise<VideoInfo>{
  const {stdout}=await run('ffprobe',['-v','error','-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-show_streams','-show_format','-of','json',file],{timeout:8000,maxBuffer:256*1024});
  return validateHighlightVideoInfo(JSON.parse(stdout));
}

/** Strictly bound MP4 remux. No external protocols, arbitrary commands, metadata, or re-encoding. */
export async function prepareHighlightVideo(source:Buffer){
  if(source.length<1||source.length>HIGHLIGHT_VIDEO_MAX_BYTES)throw new Error('MEDIA_TOO_LARGE');
  const dir=await mkdtemp(join(tmpdir(),'iy-highlight-'));
  try{
    const input=join(dir,'input.mp4'),output=join(dir,'playback.mp4'),poster=join(dir,'poster.jpg');
    await writeFile(input,source,{mode:0o600});
    const sourceInfo=await probe(input);
    const common=['-nostdin','-v','error','-max_alloc','67108864','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0','-use_absolute_path','0','-threads','1','-max_pixels','2073600','-i',input];
    await run('ffmpeg',[...common,'-map','0:v:0','-map','0:a:0?','-c','copy','-map_metadata','-1','-map_chapters','-1','-movflags','+faststart','-fs',String(HIGHLIGHT_VIDEO_MAX_BYTES),output],{timeout:12000,maxBuffer:64*1024});
    const info=await probe(output);
    if(Math.abs(info.durationMs-sourceInfo.durationMs)>100||info.width!==sourceInfo.width||info.height!==sourceInfo.height||info.hasAudio!==sourceInfo.hasAudio)throw bad();
    if((await stat(output)).size>HIGHLIGHT_VIDEO_MAX_BYTES)throw new Error('MEDIA_TOO_LARGE');
    const playbackArgs=[...common.slice(0,-1),output];
    await run('ffmpeg',[...playbackArgs,'-xerror','-map','0:v:0','-map','0:a:0?','-f','null','-'],{timeout:15000,maxBuffer:64*1024});
    await run('ffmpeg',[...playbackArgs,'-map','0:v:0','-frames:v','1','-vf','scale=480:480:force_original_aspect_ratio=decrease','-threads','1','-q:v','4','-map_metadata','-1',poster],{timeout:8000,maxBuffer:64*1024});
    if((await stat(poster)).size>1024*1024)throw bad();
    return {info,video:await readFile(output),poster:await readFile(poster)};
  }catch(error){
    if(error instanceof Error && /^MEDIA_[A-Z_]+$/u.test(error.message))throw error;
    throw new Error('MEDIA_VIDEO_PROCESSING_FAILED');
  }finally{await rm(dir,{recursive:true,force:true});}
}
