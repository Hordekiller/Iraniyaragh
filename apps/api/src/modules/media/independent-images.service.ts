import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { getRequestId } from '../../common/request-context';
import { MediaPolicyService } from './media-policy.service';
import { mediaSourceObjectKey, PRODUCT_MEDIA_STORAGE, type ProductMediaStorage } from './storage.port';
import { lockMediaReferences } from './media-reference-lock';
import type { ProductMediaArchiveDto } from './media.dto';
import type { BlogMediaUploadRequest, ProductMediaUploadResponse } from '@iranyaragh/contracts';

type Scope = 'STOREFRONT' | 'BLOG' | 'HIGHLIGHT';
const VIDEO_MAX_BYTES = 20 * 1024 * 1024;

@Injectable()
export class IndependentImagesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogIdempotencyService) private readonly idempotency: CatalogIdempotencyService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(MediaPolicyService) private readonly policy: MediaPolicyService,
    @Inject(PRODUCT_MEDIA_STORAGE) private readonly storage: ProductMediaStorage,
  ) {}

  async upload(scope: Scope, actorId: string, key: string, input: BlogMediaUploadRequest | (Omit<BlogMediaUploadRequest,'declaredMime'> & { declaredMime:'video/mp4' })): Promise<ProductMediaUploadResponse> {
    const video = scope === 'HIGHLIGHT';
    if ((input.declaredMime === 'video/mp4') !== video || !Number.isSafeInteger(input.bytes) || input.bytes < 1 || input.bytes > (video ? VIDEO_MAX_BYTES : this.policy.imageMaxBytes) || !input.altText.trim()) throw new UnprocessableEntityException({ code: 'VALIDATION_ERROR', message: 'Image size or alternative text is invalid.' });
    const result = await this.idempotency.run({ actorId: actorId, scope: `${scope.toLowerCase()}.asset.upload`, key, payload: input, execute: async tx => {
      if (video) {
        await lockMediaReferences(tx);
        const count=await tx.productMedia.count({where:{assetScope:'HIGHLIGHT',state:{in:['PENDING_UPLOAD','UPLOADED','PROCESSING','READY']}}});
        if(count>=24) throw new ConflictException({code:'MEDIA_LIMIT_EXCEEDED',message:'The highlight video library is full. Archive unused assets first.'});
      }
      const id = randomUUID();
      const row = await tx.productMedia.create({ data: { id, productId: null, assetScope: scope, kind: video ? 'VIDEO' : 'IMAGE', role: 'GALLERY', position: 0, altText: input.altText.trim(), objectKey: mediaSourceObjectKey({ productId: null, mediaId: id, declaredMime: input.declaredMime }), originalFilename: [...input.originalFilename].map(char => char.charCodeAt(0) < 32 || char === '/' || char === String.fromCharCode(92) ? '-' : char).join(''), declaredMime: input.declaredMime, declaredBytes: BigInt(input.bytes), createdById: actorId, uploadExpiresAt: new Date(Date.now() + this.policy.uploadTtlSeconds * 1000) } });
      await this.audit.record({ actorId: actorId, action: `${scope.toLowerCase()}.asset.upload.initiated`, entityType: 'ProductMedia', entityId: id, requestId: getRequestId(), metadata: { declaredBytes: input.bytes, declaredMime: input.declaredMime } }, tx);
      return { response: { id: row.id }, resourceId: id, resourceType: 'ProductMedia' };
    } });
    const row = await this.prisma.productMedia.findUniqueOrThrow({ where: { id: result.id } });
    if (row.state !== 'PENDING_UPLOAD' || row.uploadExpiresAt.getTime() <= Date.now()) throw new ConflictException({ code: 'MEDIA_UPLOAD_EXPIRED', message: 'Upload intent expired.' });
    const signed = await this.storage.presignPut({ objectKey: row.objectKey, contentType: row.declaredMime, bytes: Number(row.declaredBytes), expiresInSeconds: Math.max(1, Math.floor((row.uploadExpiresAt.getTime() - Date.now()) / 1000)) });
    return { data: { upload: { mediaId: row.id, uploadUrl: signed.url, method: 'PUT' as const, requiredHeaders: signed.requiredHeaders, expiresAt: signed.expiresAt.toISOString(), version: row.version } } };
  }

  archive(scope: Scope, actorId: string, key: string, id: string, input: ProductMediaArchiveDto) {
    return this.idempotency.run({ actorId: actorId, scope: `${scope.toLowerCase()}.asset.archive:${id}`, key, payload: input, execute: async tx => {
      if (scope !== 'BLOG') await lockMediaReferences(tx);
      const row = await tx.productMedia.findFirst({ where: { id, assetScope: scope, ...(scope === 'BLOG' ? { createdById: actorId } : {}) }, include: { _count: { select: { categoryImages: true, brandImages: true, shopReferences: true, blogPostCovers: true, blogBodyReferences: true, doorModels: true, seoPageImages: true, highlightReferences: true, trustBadgeReferences: true } } } });
      if (!row) throw new NotFoundException();
      if (Object.values(row._count).some(count => count > 0)) throw new ConflictException({ code: 'MEDIA_IN_USE', message: 'Remove all references before archiving this asset.' });
      if (scope !== 'STOREFRONT' && row.state !== 'READY' && row.state !== 'FAILED' && row.state !== 'ARCHIVED') {
        throw new ConflictException({ code: 'MEDIA_NOT_READY', message: 'Wait for processing to finish before archiving this image.' });
      }
      if (row.state !== 'ARCHIVED') {
        if (row.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Reload this asset before archiving.' });
        await tx.productMedia.update({ where: { id }, data: { state: 'ARCHIVED', archivedAt: new Date(), sourceDeleteAt: new Date(), version: { increment: 1 } } });
        await this.audit.record({ actorId: actorId, action: `${scope.toLowerCase()}.asset.archived`, entityType: 'ProductMedia', entityId: id, requestId: getRequestId() }, tx);
      }
      return { response: { data: { archived: true } }, resourceId: id, resourceType: 'ProductMedia' };
    } });
  }
}
