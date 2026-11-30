import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { SeoPageListResponse, SeoPageResponse } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { getRequestId } from '../../common/request-context';
import { HELP_TOPIC_SLUGS } from '../discovery/help-topic-slugs';
import { widestRenditionProjection } from '../media/media-url';
import type { EnvironmentVariables } from '../../config/environment';
import type { SeoPageUpdateDto } from './seo-pages.dto';

export const SEO_PAGE_KEYS = [
  'home', 'shop', 'catalog', 'categories', 'custom-doors', 'about', 'contact', 'help', 'blog', 'privacy', 'terms',
  ...HELP_TOPIC_SLUGS.map(slug => `help-${slug}`),
] as const;
const allowed = new Set<string>(SEO_PAGE_KEYS);
const fields = ['seoTitle', 'seoDescription', 'seoFocusKeyword', 'seoOgTitle', 'seoOgDescription'] as const;

@Injectable()
export class SeoPagesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditLogService, private readonly config: ConfigService<EnvironmentVariables, true>) {}

  private assertKey(key: string) { if (!allowed.has(key)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'SEO page not found.' }); }
  private record(key: string, row?: { version: number; updatedAt: Date; seoImageAssetId: string | null; seoTitle: string | null; seoDescription: string | null; seoFocusKeyword: string | null; seoOgTitle: string | null; seoOgDescription: string | null } | null) {
    return { key, version: row?.version ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null, seoImageAssetId: row?.seoImageAssetId ?? null, seoTitle: row?.seoTitle ?? null, seoDescription: row?.seoDescription ?? null, seoFocusKeyword: row?.seoFocusKeyword ?? null, seoOgTitle: row?.seoOgTitle ?? null, seoOgDescription: row?.seoOgDescription ?? null };
  }

  async getPublic(key: string) {
    this.assertKey(key);
    const row = await this.prisma.seoPage.findUnique({ where: { key }, select: { seoTitle: true, seoDescription: true, seoOgTitle: true, seoOgDescription: true, seoImageAsset: { select: { state: true, renditions: { select: { objectKey: true, width: true, height: true } } } } } });
    const image = row?.seoImageAsset?.state === 'READY' ? widestRenditionProjection(this.config.get('PUBLIC_MEDIA_ORIGIN', { infer: true }), row.seoImageAsset.renditions) : null;
    return { data: { seoTitle: row?.seoTitle ?? null, seoDescription: row?.seoDescription ?? null, seoOgTitle: row?.seoOgTitle ?? null, seoOgDescription: row?.seoOgDescription ?? null, image } };
  }

  async list(): Promise<SeoPageListResponse> {
    const rows = await this.prisma.seoPage.findMany({ where: { key: { in: [...SEO_PAGE_KEYS] } }, orderBy: { key: 'asc' } });
    const byKey = new Map(rows.map(row => [row.key, row]));
    return { data: { items: SEO_PAGE_KEYS.map(key => this.record(key, byKey.get(key))) } };
  }

  async update(actorId: string, key: string, input: SeoPageUpdateDto): Promise<SeoPageResponse> {
    this.assertKey(key);
    const metadata = Object.fromEntries(fields.filter(field => input[field] !== undefined).map(field => [field, input[field]?.trim() || null]));
    if (input.seoImageAssetId !== undefined) metadata.seoImageAssetId = input.seoImageAssetId?.trim() || null;
    if (!Object.keys(metadata).length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'At least one SEO field is required.' });
    const row = await this.prisma.$transaction(async tx => {
      if (input.seoImageAssetId && !await tx.productMedia.findFirst({ where: { id: input.seoImageAssetId, assetScope: 'STOREFRONT', state: 'READY', kind: 'IMAGE', width: { not: null }, height: { not: null }, renditions: { some: {} } }, select: { id: true } })) throw new UnprocessableEntityException({ code: 'INVALID_MEDIA', message: 'Choose a ready public image.' });
      const current = await tx.seoPage.findUnique({ where: { key }, select: { version: true } });
      if ((current?.version ?? 0) !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'SEO page version conflict.' });
      let updated;
      if (current) {
        const changed = await tx.seoPage.updateMany({ where: { key, version: input.expectedVersion }, data: { ...metadata, version: { increment: 1 } } });
        if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'SEO page version conflict.' });
        updated = await tx.seoPage.findUniqueOrThrow({ where: { key } });
      } else {
        try { updated = await tx.seoPage.create({ data: { key, ...metadata } }); }
        catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'STALE_VERSION', message: 'SEO page version conflict.' }); throw error; }
      }
      await this.audit.record({ actorId, action: 'catalog.seo_page.updated', entityType: 'SeoPage', entityId: key, requestId: getRequestId(), before: { version: current?.version ?? 0 }, after: { version: updated.version, fields: Object.keys(metadata) } }, tx);
      return updated;
    });
    return { data: { page: this.record(key, row) } };
  }
}
