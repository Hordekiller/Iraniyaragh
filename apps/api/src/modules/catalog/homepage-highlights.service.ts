import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { HighlightGroupInput, HighlightPublicGroup, HighlightPublicSlide, HomepageHighlightsAdminConfig, HomepageHighlightsUpdate } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { lockMediaReferences } from '../media/media-reference-lock';
import { publicMediaUrl, widestRenditionProjection } from '../media/media-url';

import { publicCategoryWhere, publicProductWhere } from './public-catalog-policy';

const CONFIG_ID = 'storefront';
const ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MEDIA_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const CTA = /^\/(?:products|categories|blog)\/[a-zA-Z0-9_-]{1,180}$/u;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const txt = (v: unknown, n: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= n && !Array.from(v).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const opt = (v: unknown, n: number) => v == null || txt(v, n);
const date = (v: unknown): v is string | null | undefined => v == null || (typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v)));
const invalid = () => new BadRequestException({ code:'INVALID_REQUEST', message:'Invalid or excessive highlight settings.' });

export function validateHighlightGroups(input: HomepageHighlightsUpdate): HighlightGroupInput[] {
  if (!Number.isSafeInteger(input?.expectedVersion) || input.expectedVersion < 0 || input.expectedVersion > 2147483646 || !Array.isArray(input.groups) || input.groups.length > 12) throw invalid();
  const groups = new Set<string>();
  const slides = new Set<string>();
  return input.groups.map(group => {
    if (!group || typeof group.id !== 'string' || !ID.test(group.id) || groups.has(group.id) || !txt(group.title,40) ||
      typeof group.coverMediaId !== 'string' || !MEDIA_ID.test(group.coverMediaId) || typeof group.enabled !== 'boolean' ||
      !date(group.publishAt) || !date(group.unpublishAt) || (group.publishAt && group.unpublishAt && Date.parse(group.publishAt) >= Date.parse(group.unpublishAt)) ||
      !Array.isArray(group.slides) || group.slides.length < 1 || group.slides.length > 8) throw invalid();
    groups.add(group.id);
    return {
      id:group.id, title:group.title.trim(), coverMediaId:group.coverMediaId, enabled:group.enabled,
      publishAt:group.publishAt ? new Date(group.publishAt).toISOString() : null,
      unpublishAt:group.unpublishAt ? new Date(group.unpublishAt).toISOString() : null,
      slides:group.slides.map(slide => {
        if (!slide || typeof slide.id !== 'string' || !ID.test(slide.id) || slides.has(slide.id) ||
          typeof slide.mediaId !== 'string' || !MEDIA_ID.test(slide.mediaId) || (slide.kind !== 'IMAGE' && slide.kind !== 'VIDEO') ||
          !txt(slide.alt,200) || !opt(slide.caption,300) || !opt(slide.ctaLabel,40) ||
          (slide.href != null && (typeof slide.href !== 'string' || !CTA.test(slide.href))) ||
          Boolean(slide.href) !== Boolean(slide.ctaLabel)) throw invalid();
        slides.add(slide.id);
        return { id:slide.id, mediaId:slide.mediaId, kind:slide.kind, alt:slide.alt.trim(),
          caption:slide.caption?.trim() ?? null, href:slide.href ?? null, ctaLabel:slide.ctaLabel?.trim() ?? null };
      }),
    };
  });
}

export function highlightIsLive(g: HighlightGroupInput, now: Date) {
  return g.enabled && (!g.publishAt || Date.parse(g.publishAt) <= now.getTime()) &&
   (!g.unpublishAt || Date.parse(g.unpublishAt) > now.getTime());
}
type Stored = { version: number; groups: Prisma.JsonValue };
function readConfig(row: Stored | null): HomepageHighlightsAdminConfig {
  if (!row) return { version:0, groups:[] };
  return { version:row.version, groups:validateHighlightGroups({ expectedVersion:row.version, groups:row.groups as unknown as HighlightGroupInput[] }) };
}

@Injectable()
export class HomepageHighlightsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  private async images(ids: string[], tx: Pick<PrismaService,'productMedia'>) {
    if (!ids.length) return new Map<string,{coverUrl:string;slideUrl:string}>();
    const rows = await tx.productMedia.findMany({ where: {id:{in:ids},assetScope:'STOREFRONT',productId:null,kind:'IMAGE',state:'READY'}, include:{renditions:true} });
    const origin = this.config.get<string>('PUBLIC_MEDIA_ORIGIN') ?? 'http://localhost:9000/products';
    const result = new Map<string,{coverUrl:string;slideUrl:string}>();
    for (const row of rows) {
      const available=row.renditions.filter(r=>r.format==='webp'||r.format==='jpeg');
      const thumbnail=available.find(r=>r.purpose==='THUMBNAIL'&&r.format==='webp')??available.find(r=>r.purpose==='THUMBNAIL');
      const detail=available.find(r=>r.purpose==='DETAIL_MD'&&r.format==='webp')??available.find(r=>r.purpose==='DETAIL_MD')??widestRenditionProjection(origin,available);
      if(thumbnail&&detail){
        const slideUrl='url' in detail?detail.url:publicMediaUrl(origin,detail.objectKey);
        result.set(row.id,{coverUrl:publicMediaUrl(origin,thumbnail.objectKey),slideUrl});
      }
    }
    return result;
  }

  private async videos(ids:string[],tx:Pick<PrismaService,'productMedia'>,publicRead=true){
    const result=new Map<string,{url:string;posterUrl:string}>();
    if (!ids.length || (publicRead && this.config.get<boolean>('HIGHLIGHT_VIDEO_ENABLED')!==true)) return result;
    const rows=await tx.productMedia.findMany({where:{id:{in:ids},assetScope:'HIGHLIGHT',kind:'VIDEO',state:'READY',productId:null,detectedMime:'video/mp4',durationMs:{gt:0,lte:30000}},include:{renditions:true}});
    const origin=this.config.get<string>('PUBLIC_MEDIA_ORIGIN')??'http://localhost:9000/products';
    for(const row of rows){
      const playback=row.renditions.find(r=>r.purpose==='VIDEO_PLAYBACK'&&r.format==='mp4');
      const poster=row.renditions.find(r=>r.purpose==='THUMBNAIL'&&r.format==='jpeg');
      if(playback&&poster)result.set(row.id,{url:publicMediaUrl(origin,playback.objectKey),posterUrl:publicMediaUrl(origin,poster.objectKey)});
    }
    return result;
  }

  async readAdmin(): Promise<HomepageHighlightsAdminConfig> {
    return readConfig(await this.prisma.homepageHighlightConfig.findUnique({where:{id:CONFIG_ID}}));
  }

  async readPublic(now = new Date()): Promise<{ highlights: HighlightPublicGroup[] }> {
    return this.prisma.$transaction(async tx => {
      const {groups} = readConfig(await tx.homepageHighlightConfig.findUnique({where:{id:CONFIG_ID}}));
      const live = groups.filter(g => highlightIsLive(g,now));
      const ids = [...new Set(live.flatMap(g=>[g.coverMediaId,...g.slides.filter(s => s.kind === 'IMAGE').map(s=>s.mediaId)]))];
      const images = await this.images(ids,tx);
      const videos = await this.videos([...new Set(live.flatMap(g=>g.slides.filter(s=>s.kind==='VIDEO').map(s=>s.mediaId)))],tx);
      const targetSlugs = (kind: string) => [...new Set(live.flatMap(g => g.slides.flatMap(s => s.href?.startsWith('/'+kind+'/') ? [s.href.slice(kind.length+2)] : [])))];
      const productSlugs=targetSlugs('products'), categorySlugs=targetSlugs('categories'), blogSlugs=targetSlugs('blog');
      const products=productSlugs.length ? await tx.product.findMany({where:{slug:{in:productSlugs},status:'ACTIVE',...publicProductWhere},select:{slug:true}}) : [];
      const categories=categorySlugs.length ? await tx.category.findMany({where:{slug:{in:categorySlugs},...publicCategoryWhere},select:{slug:true}}) : [];
      const posts=blogSlugs.length ? await tx.blogPost.findMany({where:{slug:{in:blogSlugs},status:'PUBLISHED',publishedAt:{lte:now}},select:{slug:true}}) : [];
      const paths=new Set([...products.map(p=>'/products/'+p.slug),...categories.map(c=>'/categories/'+c.slug),...posts.map(p=>'/blog/'+p.slug)]);
      return {highlights: live.flatMap(g => {
        const coverUrl = images.get(g.coverMediaId)?.coverUrl;
        const slides = g.slides.flatMap<HighlightPublicSlide>(s => {
          const base={id:s.id,alt:s.alt,caption:s.caption??undefined,...(s.href && paths.has(s.href) ? { href:s.href,ctaLabel:s.ctaLabel??undefined } : {})};
          if(s.kind==='VIDEO'){
            const video=videos.get(s.mediaId);return video?[{...base,kind:'VIDEO',...video}]:[];
          }
          const url=images.get(s.mediaId)?.slideUrl;return url?[{...base,kind:'IMAGE',url}]:[];
        });
        return coverUrl && slides.length === g.slides.length ? [{id:g.id,title:g.title,coverUrl,slides}] : [];
      })};
    }, {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:5000,maxWait:2000});
  }

  async update(actorId:string,requestId:string,raw:HomepageHighlightsUpdate,key:string):Promise<HomepageHighlightsAdminConfig> {
    const groups = validateHighlightGroups(raw);
    // Configuration may retain ready media while video delivery is disabled. Public projection still fails closed.
    const keyHash = sha(key);
    const payloadHash = sha(JSON.stringify({expectedVersion:raw.expectedVersion,groups}));
    return this.prisma.$transaction(async tx => {
      // Shared with storefront archive and orphan cleanup, preventing READY-to-ARCHIVED races.
      await lockMediaReferences(tx);
      const replay = await tx.homepageHighlightCommand.findUnique({where:{actorId_keyHash:{actorId,keyHash}}});
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw new ConflictException({code:'IDEMPOTENCY_CONFLICT',message:'Different highlight request for this retry key.'});
        return replay.response as unknown as HomepageHighlightsAdminConfig;
      }
      const before = readConfig(await tx.homepageHighlightConfig.findUnique({where:{id:CONFIG_ID}}));
      if (before.version !== raw.expectedVersion) throw new ConflictException({code:'STALE_VERSION',message:'Reload highlight settings.'});
      const imageIds = [...new Set(groups.flatMap(g=>[g.coverMediaId,...g.slides.filter(s=>s.kind==='IMAGE').map(s=>s.mediaId)]))];
      const videoIds = [...new Set(groups.flatMap(g=>g.slides.filter(s=>s.kind==='VIDEO').map(s=>s.mediaId)))];
      const ids=[...new Set([...imageIds,...videoIds])];
      const images = await this.images(imageIds,tx);
      const videos = await this.videos(videoIds,tx,false);
      if (imageIds.some(id=>!images.has(id)) || videoIds.some(id=>!videos.has(id))) throw new BadRequestException({code:'INVALID_MEDIA',message:'Select only ready, processed media supported by this environment.'});
      const version = before.version + 1;
      const data = groups as unknown as Prisma.InputJsonValue;
      await tx.homepageHighlightConfig.upsert({where:{id:CONFIG_ID},create:{id:CONFIG_ID,version,groups:data},update:{version,groups:data}});
      await tx.homepageHighlightMediaReference.deleteMany({where:{configId:CONFIG_ID}});
      if (ids.length) await tx.homepageHighlightMediaReference.createMany({data:ids.map(mediaId=>({configId:CONFIG_ID,mediaId}))});
      const result = {version,groups};
      await this.audit.record({actorId,requestId,action:'storefront.homepage_highlights.updated',entityType:'homepage_highlight_config',entityId:CONFIG_ID,before,after:result},tx);
      await tx.homepageHighlightCommand.create({data:{actorId,keyHash,payloadHash,response:result as unknown as Prisma.InputJsonObject}});
      return result;
    },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:5000,maxWait:2000});
  }
}
