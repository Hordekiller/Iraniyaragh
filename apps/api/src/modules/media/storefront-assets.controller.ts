import { Body, Controller, Get, Headers, Inject, Param, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiHeader, ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsString, IsOptional, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../../database/prisma.service';
import { CurrentPrincipal, RequireAuthentication, RequireFreshAuthentication, RequirePermission } from '../auth/auth.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { IndependentImagesService } from './independent-images.service';
import { MediaService } from './media.service';
import { ProductMediaArchiveDto, ProductMediaConfirmDto } from './media.dto';
import { widestRenditionProjection } from './media-url';

export class AssetListDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @IsOptional() @IsString() @MaxLength(128) selectedId?: string;
}

export class StorefrontAssetUploadDto {
  @ApiProperty({ type: String, maxLength: 255 }) @IsString() @MaxLength(255) originalFilename!: string;
  @ApiProperty({ enum: ['image/jpeg', 'image/png', 'image/webp'] }) @IsIn(['image/jpeg', 'image/png', 'image/webp']) declaredMime!: 'image/jpeg' | 'image/png' | 'image/webp';
  @ApiProperty({ type: Number, minimum: 1, maximum: 20 * 1024 * 1024 }) @IsInt() @Min(1) @Max(20 * 1024 * 1024) bytes!: number;
  @ApiProperty({ type: String, maxLength: 200 }) @IsString() @MaxLength(200) altText!: string;
}

/** Independent assets share product media's quarantine, scanner, worker and rendition lifecycle. */
@Controller({ path: 'catalog/admin/storefront-assets', version: '1' })
@RequireAuthentication('STAFF_MFA')
@RequirePermission('catalog.media.write')
export class StorefrontAssetsController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IndependentImagesService) private readonly images: IndependentImagesService,
    @Inject(MediaService) private readonly media: MediaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get()
  @RequirePermission('catalog.media.read')
  async list(@Query() query: AssetListDto) {
    const rows = await this.prisma.productMedia.findMany({ where: { assetScope: 'STOREFRONT', state: { not: 'ARCHIVED' } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100, skip: (query.page - 1) * 100, include: { renditions: true } });
    if (query.selectedId && !rows.some(row => row.id === query.selectedId)) {
      const selected = await this.prisma.productMedia.findFirst({ where: { id: query.selectedId, assetScope: 'STOREFRONT', state: { not: 'ARCHIVED' } }, include: { renditions: true } });
      if (selected) rows.push(selected);
    }
    return { data: { items: rows.map(row => ({ id: row.id, state: row.state, version: row.version, altText: row.altText, failureCode: row.failureCode, image: row.state === 'READY' ? widestRenditionProjection(this.config.get<string>('PUBLIC_MEDIA_ORIGIN') ?? 'http://localhost:9000/products', row.renditions) : null })) } };
  }

  @Post('uploads')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async upload(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Body() input: StorefrontAssetUploadDto) {
    return this.images.upload('STOREFRONT', principal.userId, key, input);
  }

  @Post(':id/confirm')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  confirm(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Param('id') id: string, @Body() input: ProductMediaConfirmDto) {
    return this.media.confirmUpload(principal.userId, key, null, id, input, { scope: 'STOREFRONT' });
  }

  @Post(':id/archive')
  @RequireFreshAuthentication('STAFF_MFA')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  archive(@CurrentPrincipal() principal: AuthPrincipalContext, @Headers('idempotency-key') key: string, @Param('id') id: string, @Body() input: ProductMediaArchiveDto) {
    return this.images.archive('STOREFRONT', principal.userId, key, id, input);
  }
}
