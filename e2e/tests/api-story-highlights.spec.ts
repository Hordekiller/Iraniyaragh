import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { signInStaff } from './staff-auth';

const API = '/api/v1/catalog';
const configPath = API + '/homepage-highlights/admin';
const publicPath = API + '/homepage-highlights';
const realWebUrl = process.env.WEB_E2E_REAL_URL ?? 'http://127.0.0.1:4174';
type Asset = { id: string; state: string; version: number; failureCode: string | null; durationMs?: number };
type Upload = { mediaId: string; uploadUrl: string; requiredHeaders: Record<string, string> };

function newVideo(): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'story-e2e-'));
  try {
    const file = join(dir, 'sample.mp4');
    execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=320x240:r=24','-t','2','-an','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-movflags','+faststart',file], { timeout: 15000 });
    return readFileSync(file);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

function auth(token: string, key = randomUUID()) {
  return { authorization: `Bearer ${token}`, 'idempotency-key': key };
}

async function uploadAndWait(request: APIRequestContext, token: string, kind: 'IMAGE'|'VIDEO', bytes: Buffer, created: Array<{path:string;id:string}>) {
  const path = API + '/admin/' + (kind === 'IMAGE' ? 'storefront-assets' : 'highlight-videos');
  const response = await request.post(path + '/uploads',{headers:auth(token),data:{
    originalFilename:kind === 'IMAGE'?'cover.jpg':'sample.mp4',
    declaredMime:kind === 'IMAGE'?'image/jpeg':'video/mp4',
    bytes:bytes.length,altText:'Story CI fixture',
  }});
  expect(response.status()).toBe(201);
  const upload = (await response.json()).data.upload as Upload;
  expect(new URL(upload.uploadUrl).hostname).toBe('127.0.0.1');
  created.push({path,id:upload.mediaId});
  expect((await request.put(upload.uploadUrl,{headers:upload.requiredHeaders,data:bytes})).status()).toBe(200);
  const source=new URL(upload.uploadUrl);source.search='';
  expect((await request.get(source.href)).status()).toBe(403);
  expect((await request.post(path+'/'+upload.mediaId+'/confirm',{headers:auth(token),data:{}})).status()).toBe(201);
  let asset:Asset|undefined;
  await expect.poll(async()=>{
    const list=await request.get(path,{headers:auth(token),params:{selectedId:upload.mediaId}});
    expect(list.status()).toBe(200);
    const body=await list.json();
    if(kind==='VIDEO')expect(body.data.enabled).toBe(true);
    asset=(body.data.items as Asset[]).find(r=>r.id===upload.mediaId);
    return asset?.state;
  },{timeout:60000,intervals:[500,1000,1500]}).toMatch(/^(READY|FAILED)$/);
  expect(asset?.state, `Media worker terminal result: ${asset?.failureCode ?? 'no failure code'}`).toBe('READY');
  expect((await request.get(source.href)).status()).toBe(403);
  return {path,asset:asset!};
}

test('real isolated highlights upload, worker, feed, playback and archive protection', async ({request,browser},testInfo) => {
  // This mutates the seeded, disposable CI database only. Fail rather than skip.
  expect(process.env.NODE_ENV).toBe('test');
  expect(process.env.HIGHLIGHT_VIDEO_ENABLED).toBe('true');
  expect(new URL(testInfo.project.use.baseURL??'').hostname).toBe('127.0.0.1');
  expect(new URL(realWebUrl).hostname).toBe('127.0.0.1');
  test.setTimeout(240000);
  const {accessToken:token}=await signInStaff(request);
  const initial=await request.get(configPath,{headers:auth(token)});
  expect(initial.status()).toBe(200);
  const original=(await initial.json()).data.config;
  const created:Array<{path:string;id:string}>=[];
  const id=randomUUID();
  const title='Story CI '+id.slice(0,8);
  let appliedVersion:number|undefined;
  try {
    const photo=await uploadAndWait(request,token,'IMAGE',readFileSync(resolve(__dirname,'../../apps/web/public/images/hero1.jpg')),created);
    const video=await uploadAndWait(request,token,'VIDEO',newVideo(),created);
    expect(video.asset.durationMs).toBe(2000);
    const categories=await request.get(API+'/categories');
    expect(categories.status()).toBe(200);
    const category=(await categories.json()).data.items.find((item:{slug:string})=>/^[a-zA-Z0-9_-]{1,180}$/.test(item.slug));
    expect(category).toBeTruthy();
    const categoryHref='/categories/'+category.slug;
    const linkLabel='Story category '+id.slice(0,8);
    const group={id,title,coverMediaId:photo.asset.id,enabled:true,publishAt:null,unpublishAt:null,slides:[
      {id:'photo-'+id,mediaId:photo.asset.id,kind:'IMAGE',alt:'Story CI image',caption:null,href:categoryHref,ctaLabel:linkLabel},
      {id:'video-'+id,mediaId:video.asset.id,kind:'VIDEO',alt:'Story CI video',caption:null,href:'/products/missing-'+id,ctaLabel:'Missing draft link'},
    ]};
    const payload={expectedVersion:original.version,groups:[group]};
    const key=randomUUID();
    const saved=await request.put(configPath,{headers:auth(token,key),data:payload});
    expect(saved.status()).toBe(200);
    appliedVersion=(await saved.json()).data.config.version;
    expect(appliedVersion).toBe(original.version+1);
    const replay=await request.put(configPath,{headers:auth(token,key),data:payload});
    expect(replay.status()).toBe(200);
    expect((await replay.json()).data.config.version).toBe(appliedVersion);
    const stale=await request.put(configPath,{headers:auth(token),data:payload});
    expect(stale.status()).toBe(409);
    const published=await request.get(publicPath);
    expect(published.status()).toBe(200);
    const feed=(await published.json()).data.highlights;
    expect(feed).toHaveLength(1);
    expect(feed[0].id).toBe(id);
    expect(feed[0].slides.map((s:{kind:string})=>s.kind)).toEqual(['IMAGE','VIDEO']);
    expect(feed[0].slides[0]).toMatchObject({href:categoryHref,ctaLabel:linkLabel});
    expect(feed[0].slides[1]).not.toHaveProperty('href');
    const raw=await request.get(realWebUrl);
    expect(raw.status()).toBe(200);
    expect(await raw.text()).toContain('>'+title+': '+linkLabel+'</a>');
    const clip=feed[0].slides[1];
    expect(new URL(clip.url).hostname).toBe('127.0.0.1');
    expect(new URL(clip.posterUrl).hostname).toBe('127.0.0.1');
    const ranged=await request.get(clip.url,{headers:{range:'bytes=0-99'}});
    expect(ranged.status()).toBe(206);
    expect(ranged.headers()['content-range']).toMatch(/^bytes 0-99\/\d+$/);
    expect(ranged.headers()['content-type']).toContain('video/mp4');
    expect((await ranged.body()).length).toBe(100);
    const poster=await request.get(clip.posterUrl);
    expect(poster.status()).toBe(200);
    expect(poster.headers()['content-type']).toContain('image/jpeg');
    for(const asset of [photo,video]) {
      const archive=await request.post(asset.path+'/'+asset.asset.id+'/archive',{headers:auth(token),data:{expectedVersion:asset.asset.version}});
      expect(archive.status()).toBe(409);
      expect((await archive.json()).code).toBe('MEDIA_IN_USE');
    }
    const context=await browser.newContext({storageState:{cookies:[],origins:[{origin:new URL(realWebUrl).origin,localStorage:[{name:'iraniyaragh_analytics_consent',value:'rejected'}]}]}});
    try{
      const page=await context.newPage();
      let videoRequests=0, highlightRequests=0;
      page.on('request',r=>{if(r.url()===clip.url)videoRequests++; if(new URL(r.url()).pathname===publicPath)highlightRequests++;});
      await page.goto(realWebUrl);
      const strip=page.getByRole('region',{name:'استوری و هایلایت'});
      await expect(strip.getByRole('link',{name:title+': '+linkLabel})).toHaveAttribute('href',categoryHref);
      expect(highlightRequests).toBe(0);
      await strip.getByRole('button',{name:title}).click();
      const dialog=page.getByRole('dialog',{name:title});
      await expect(dialog.getByRole('img',{name:'Story CI image'})).toBeVisible();
      expect(videoRequests).toBe(0);
      await dialog.getByRole('button',{name:'بعدی'}).click();
      const media=dialog.locator('video');
      await expect(media).toBeVisible();
      await expect(media).toHaveAttribute('src',clip.url);
      await media.evaluate((element:HTMLVideoElement)=>{element.muted=true;return element.play();});
      await expect.poll(()=>media.evaluate((element:HTMLVideoElement)=>element.currentTime),{timeout:10000}).toBeGreaterThan(0.1);
      expect(videoRequests).toBeGreaterThan(0);
    }finally{await context.close();}
  }finally{
    if(appliedVersion!==undefined){
      const restored=await request.put(configPath,{headers:auth(token),data:{expectedVersion:appliedVersion,groups:original.groups}});
      expect(restored.status()).toBe(200);
    }
    for(const {path,id:mediaId} of created){
      const list=await request.get(path,{headers:auth(token),params:{selectedId:mediaId}});
      const row=((await list.json()).data.items as Asset[]).find(r=>r.id===mediaId);
      if(row?.state==='READY'||row?.state==='FAILED'){
        expect((await request.post(path+'/'+mediaId+'/archive',{headers:auth(token),data:{expectedVersion:row.version}})).status()).toBe(201);
      }
    }
  }
});
