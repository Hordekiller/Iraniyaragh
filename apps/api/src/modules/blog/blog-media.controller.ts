import { Body, Controller, Get, Header, Headers, Inject, NotFoundException, Param, Post, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiBody, ApiHeader, ApiOperation, ApiParam, ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import type { BlogMediaStatusResponse, ProductMediaUploadResponse } from '@iranyaragh/contracts';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { IndependentImagesService } from '../media/independent-images.service';
import { ProductMediaArchiveDto, ProductMediaConfirmDto } from '../media/media.dto';
import { MediaService } from '../media/media.service';
import { widestRenditionProjection } from '../media/media-url';
import { StorefrontAssetUploadDto } from '../media/storefront-assets.controller';

export class BlogMediaUploadDto extends StorefrontAssetUploadDto {
  @ApiProperty({ type: String, maxLength: 200, description: 'Persian text describing the image' })
  @IsString()
  @MaxLength(200)
  @Matches(/(?=\p{Script=Arabic})\p{Letter}/u, { message: 'Provide a Persian description of the image.' })
  declare altText: string;
}

class ImageParam {
  @Matches(/^[A-Za-z0-9_-]{1,128}$/u) id!: string;
}

const pipe = (expectedType: new () => object) => new ValidationPipe({ expectedType, whitelist: true, forbidNonWhitelisted: true, transform: true });

@Controller({ path: 'blog/admin/media', version: '1' })
@ApiBearerAuth('access-token')
@RequireAuthentication('STAFF_MFA')
@RequirePermission('blog.write')
export class BlogMediaController {
  constructor(
    @Inject(IndependentImagesService) private readonly images: IndependentImagesService,
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Post('uploads')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiBody({ type: BlogMediaUploadDto })
  @ApiOperation({ summary: 'Create a signed quarantine upload for a blog image' })
  upload(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Body(pipe(BlogMediaUploadDto)) input: BlogMediaUploadDto): Promise<ProductMediaUploadResponse> {
    return this.images.upload('BLOG', principal.userId, normalizeIdempotencyKey(key), input);
  }

  @Post(':id/confirm')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiParam({ name: 'id', type: String })
  @ApiBody({ type: ProductMediaConfirmDto })
  @ApiOperation({ summary: 'Confirm an owned blog upload and enqueue processing' })
  confirm(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Param(pipe(ImageParam)) { id }: ImageParam, @Body(pipe(ProductMediaConfirmDto)) input: ProductMediaConfirmDto) {
    return this.media.confirmUpload(principal.userId, normalizeIdempotencyKey(key), null, id, input, { scope: 'BLOG', ownerId: principal.userId });
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiParam({ name: 'id', type: String })
  @ApiOperation({ summary: 'Read processing status and the ready preview of an owned blog upload' })
  async status(@CurrentPrincipal() principal: AuthPrincipalContext, @Param(pipe(ImageParam)) { id }: ImageParam): Promise<BlogMediaStatusResponse> {
    const row = await this.prisma.productMedia.findFirst({ where: { id, assetScope: 'BLOG', createdById: principal.userId }, include: { renditions: true } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Blog image not found.' });
    const projection = row.state === 'READY' ? widestRenditionProjection(this.config.get<string>('PUBLIC_MEDIA_ORIGIN') ?? 'http://localhost:9000/products', row.renditions) : null;
    return { data: { state: row.state, version: row.version, failureCode: row.failureCode, image: projection ? { ...projection, id, alt: row.altText ?? '', productName: '' } : null } };
  }

  @Post(':id/archive')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiParam({ name: 'id', type: String })
  @ApiBody({ type: ProductMediaArchiveDto })
  @ApiOperation({ summary: 'Archive an owned blog image once it is no longer referenced' })
  archive(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string | undefined, @Param(pipe(ImageParam)) { id }: ImageParam, @Body(pipe(ProductMediaArchiveDto)) input: ProductMediaArchiveDto) {
    return this.images.archive('BLOG', principal.userId, normalizeIdempotencyKey(key), id, input);
  }
}
