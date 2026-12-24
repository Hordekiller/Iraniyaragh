import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PRODUCT_MEDIA_MALWARE_SCANNER, type ProductMediaMalwareScanner } from './malware-scanner.port';
import { mediaRenditionObjectKey, PRODUCT_MEDIA_STORAGE, type ProductMediaStorage } from './storage.port';
import { HIGHLIGHT_VIDEO_MAX_BYTES, prepareHighlightVideo } from './highlight-video-codec';

@Injectable()
export class HighlightVideoProcessor {
  constructor(@Inject(PrismaService) private readonly prisma:PrismaService,
    @Inject(PRODUCT_MEDIA_STORAGE) private readonly storage:ProductMediaStorage,
    @Inject(PRODUCT_MEDIA_MALWARE_SCANNER) private readonly scanner:ProductMediaMalwareScanner){}
  private tail:Promise<void>=Promise.resolve();
  /** Serialize expensive processing within the existing worker process. */
  async process(mediaId:string,finalAttempt:boolean):Promise<boolean>{
    const row=await this.prisma.productMedia.findUnique({where:{id:mediaId}});
    if(!row || row.assetScope!=='HIGHLIGHT')return false;
    const work=this.tail.then(()=>this.processScoped(mediaId,finalAttempt));
    this.tail=work.catch(()=>undefined);
    await work;
    return true;
  }
  private async processScoped(mediaId:string,finalAttempt:boolean):Promise<void>{
    const row=await this.prisma.productMedia.findFirst({where:{id:mediaId,assetScope:'HIGHLIGHT',kind:'VIDEO',state:{in:['UPLOADED','PROCESSING']}}});
    if(!row)return;
    const claim = await this.prisma.productMedia.updateMany({where:{id:mediaId,state:row.state,version:row.version},data:{state:'PROCESSING',version:{increment:1},failureCode:null}});
    if(claim.count!==1)return;
    const claimedVersion=row.version+1;
    const attemptedKeys:string[]=[];
    try{
      const chunks:Buffer[]=[];let bytes=0;
      for await(const chunk of await this.storage.getObject(row.objectKey) as AsyncIterable<Buffer|string>){
        const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);bytes+=b.length;if(bytes>HIGHLIGHT_VIDEO_MAX_BYTES)throw new Error('MEDIA_TOO_LARGE');chunks.push(b);
      }
      const source=Buffer.concat(chunks);
      if(BigInt(source.length)!==row.declaredBytes || row.declaredMime!=='video/mp4' || (await fileTypeFromBuffer(source))?.mime!=='video/mp4')throw new Error('MEDIA_TYPE_UNSUPPORTED');
      const scan=await this.scanner.scan(source);
      if(scan!=='CLEAN')throw new Error(scan==='INFECTED'?'MEDIA_MALWARE_DETECTED':'MEDIA_SCANNER_UNAVAILABLE');
      const {info,video,poster}=await prepareHighlightVideo(source);
      const posterMetadata=await sharp(poster,{limitInputPixels:480*480}).metadata();
      if(!posterMetadata.width||!posterMetadata.height)throw new Error('MEDIA_VIDEO_PROCESSING_FAILED');
      const renditions:Prisma.ProductMediaRenditionCreateManyInput[]=[];
      for(const r of [
        {purpose:'VIDEO_PLAYBACK' as const, format:'mp4' as const,body:video,contentType:'video/mp4',width:info.width,height:info.height},
        {purpose:'THUMBNAIL' as const,format:'jpeg' as const,body:poster,contentType:'image/jpeg',width:posterMetadata.width,height:posterMetadata.height},
      ]){
        const objectKey=mediaRenditionObjectKey({productId:null,mediaId,mediaVersion:claimedVersion+1,purpose:r.purpose,format:r.format});
        const checksumSha256=createHash('sha256').update(r.body).digest('hex');
        attemptedKeys.push(objectKey);
        await this.storage.putObject({objectKey,body:r.body,contentType:r.contentType,checksumSha256});
        renditions.push({id:randomUUID(),mediaId,purpose:r.purpose,format:r.format,objectKey,bytes:BigInt(r.body.length),width:r.width,height:r.height,checksumSha256});
      }
      await this.prisma.$transaction(async tx=>{
        const updated=await tx.productMedia.updateMany({where:{id:mediaId,state:'PROCESSING',version:claimedVersion},data:{state:'READY',detectedMime:'video/mp4',bytes:BigInt(source.length),width:info.width,height:info.height,durationMs:info.durationMs,hasAudio:info.hasAudio,checksumSha256:createHash('sha256').update(source).digest('hex'),sourceDeleteAt:new Date(Date.now()+7*86400000),version:{increment:1}}});
        if(updated.count!==1)throw new Error('MEDIA_STATE_CONFLICT');
        await tx.productMediaRendition.deleteMany({where:{mediaId}});
        await tx.productMediaRendition.createMany({data:renditions});
      });
    }catch(error){
      const code=error instanceof Error && /^MEDIA_[A-Z_]+$/u.test(error.message)?error.message:'MEDIA_VIDEO_PROCESSING_FAILED';
      // A timeout may conceal a committed database transaction; never delete a recorded rendition.
      if(attemptedKeys.length){
        try{
          const recorded=await this.prisma.productMediaRendition.findMany({where:{objectKey:{in:attemptedKeys}},select:{objectKey:true}});
          const liveKeys=new Set(recorded.map(r=>r.objectKey));
          for(const objectKey of attemptedKeys)if(!liveKeys.has(objectKey))await this.storage.deleteObject(objectKey);
        }catch{/* Preserve uncertain objects rather than deleting live media. */}
      }
      await this.prisma.productMedia.updateMany({where:{id:mediaId,state:'PROCESSING',version:claimedVersion},data:finalAttempt?{state:'FAILED',failureCode:code,sourceDeleteAt:new Date(Date.now()+86400000),version:{increment:1}}:{failureCode:code}});
      throw new Error(code);
    }
  }
}
