import { Body, Controller, Get, Header, Headers, Inject, Param, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import type { HighlightVideoAssetListResponse } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { IndependentImagesService } from './independent-images.service';
import { MediaService } from './media.service';
import { ProductMediaArchiveDto, ProductMediaConfirmDto } from './media.dto';
import { publicMediaUrl } from './media-url';
import { AssetListDto } from './storefront-assets.controller';
import { HIGHLIGHT_VIDEO_MAX_BYTES } from './highlight-video-codec';

export class HighlightVideoUploadDto {
  @ApiProperty({type:String,maxLength:255}) @IsString() @MaxLength(255) originalFilename!:string;
  @ApiProperty({enum:['video/mp4']}) @IsIn(['video/mp4']) declaredMime!:'video/mp4';
  @ApiProperty({type:Number,minimum:1,maximum:HIGHLIGHT_VIDEO_MAX_BYTES}) @IsInt() @Min(1) @Max(HIGHLIGHT_VIDEO_MAX_BYTES) bytes!:number;
  @ApiProperty({type:String,maxLength:200}) @IsString() @MaxLength(200) altText!:string;
}
@Controller({path:'catalog/admin/highlight-videos',version:'1'})
@ApiBearerAuth('access-token')
@RequireAuthentication('STAFF_MFA')
@RequirePermission('catalog.media.write')
export class HighlightVideoController {
  constructor(@Inject(PrismaService) private readonly prisma:PrismaService,
    @Inject(IndependentImagesService) private readonly assets:IndependentImagesService,
    @Inject(MediaService) private readonly media:MediaService,
    @Inject(ConfigService) private readonly config:ConfigService){}
  private enabled(){return this.config.get<boolean>('HIGHLIGHT_VIDEO_ENABLED')===true;}
  private requireEnabled(){if(!this.enabled())throw new ServiceUnavailableException({code:'OPERATION_UNSUPPORTED',message:'Highlight video uploads are disabled.'});}
  @Get()
  @Header('Cache-Control','no-store')
  @RequirePermission('catalog.media.read')
  async list(@Query() query:AssetListDto):Promise<HighlightVideoAssetListResponse>{
    const where={assetScope:'HIGHLIGHT',productId:null,state:{not:'ARCHIVED' as const}};
    const rows=await this.prisma.productMedia.findMany({where,orderBy:[{createdAt:'desc'},{id:'asc'}],take:100,skip:(query.page-1)*100,include:{renditions:true}});
    if(query.selectedId&&!rows.some(r=>r.id===query.selectedId)){
      const row=await this.prisma.productMedia.findFirst({where:{...where,id:query.selectedId},include:{renditions:true}});
      if(row)rows.push(row);
    }
    const origin=this.config.get<string>('PUBLIC_MEDIA_ORIGIN')??'http://localhost:9000/products';
    return {data:{enabled:this.enabled(),items:rows.map(row=>{
      const poster=row.state==='READY'?row.renditions.find(r=>r.purpose==='THUMBNAIL'&&r.format==='jpeg'):undefined;
      return {id:row.id,state:row.state,version:row.version,altText:row.altText,failureCode:row.failureCode,posterUrl:poster?publicMediaUrl(origin,poster.objectKey):null,durationMs:row.durationMs};
    })}};
  }
  @Post('uploads')
  @ApiBody({type:HighlightVideoUploadDto})
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({name:'Idempotency-Key',required:true})
  upload(@CurrentPrincipal() principal:AuthPrincipalContext,@Headers('idempotency-key') key:string,@Body() input:HighlightVideoUploadDto){
    this.requireEnabled();return this.assets.upload('HIGHLIGHT',principal.userId,key,input);
  }
  @Post(':id/confirm')
  @ApiBody({type:ProductMediaConfirmDto})
  @ApiHeader({name:'Idempotency-Key',required:true})
  confirm(@CurrentPrincipal() principal:AuthPrincipalContext,@Headers('idempotency-key') key:string,@Param('id') id:string,@Body() input:ProductMediaConfirmDto){
    this.requireEnabled();return this.media.confirmUpload(principal.userId,key,null,id,input,{scope:'HIGHLIGHT'});
  }
  @Post(':id/archive')
  @ApiBody({type:ProductMediaArchiveDto})
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({name:'Idempotency-Key',required:true})
  archive(@CurrentPrincipal() principal:AuthPrincipalContext,@Headers('idempotency-key') key:string,@Param('id') id:string,@Body() input:ProductMediaArchiveDto){
    return this.assets.archive('HIGHLIGHT',principal.userId,key,id,input);
  }
}
