import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma, type HomepageCollectionConfig } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { HomepageBenefit, HomepageCollectionSection, HomepageCollectionsConfig, HomepageCollectionsUpdate } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';

const CONFIG_ID = 'storefront';
const MAX_SECTIONS = 8;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const EMPTY: HomepageCollectionSection[] = [];
// Initial editable defaults; the migration seeds them for existing rows.
export const DEFAULT_HOMEPAGE_BENEFITS: HomepageBenefit[] = [
  {
    "id": "consultation",
    "title": "مشاوره تخصصی",
    "subtitle": "راهنمای انتخاب یراق",
    "href": "/help",
    "enabled": true
  },
  {
    "id": "local-online",
    "title": "خرید حضوری و آنلاین",
    "subtitle": "فروشگاه ایرانی یراق در کرج",
    "href": "/about",
    "enabled": true
  },
  {
    "id": "project",
    "title": "تأمین پروژه‌ای",
    "subtitle": "برای همکاران و کابینت‌سازان",
    "href": "/help",
    "enabled": true
  }
];
const benefitIds = new Set(['consultation', 'local-online', 'project']);
const benefitHrefs = new Set(['/help', '/about', '/contact']);

function validateBenefits(benefits: HomepageBenefit[] | undefined): HomepageBenefit[] | undefined {
  if (benefits === undefined) return undefined;
  const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
  if (!Array.isArray(benefits) || benefits.length !== benefitIds.size ||
    new Set(benefits.map(item => item?.id)).size !== benefitIds.size ||
    !benefits.every(item => item && benefitIds.has(item.id) && benefitHrefs.has(item.href) &&
      text(item.title, 60) && text(item.subtitle, 100) && typeof item.enabled === 'boolean')) {
    throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Choose three unique benefit tiles with valid text and a supported internal link.' });
  }
  return benefits.map(item => ({ id: item.id, title: item.title.trim(), subtitle: item.subtitle.trim(), href: item.href, enabled: item.enabled }));
}

function project(row: HomepageCollectionConfig | null): HomepageCollectionsConfig {
  return {
    version: row?.version ?? 0,
    sections: (row?.sections ?? EMPTY) as unknown as HomepageCollectionSection[],
    benefits: (row?.benefits ?? DEFAULT_HOMEPAGE_BENEFITS) as unknown as HomepageBenefit[],
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

function validate(input: HomepageCollectionsUpdate): HomepageCollectionSection[] {
  const sections = input?.sections;
  const valid = Number.isSafeInteger(input?.expectedVersion) && input.expectedVersion >= 0 && Array.isArray(sections) && sections.length <= MAX_SECTIONS &&
    sections.every(section => section && typeof section.categoryId === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(section.categoryId) &&
      (section.sortBy === 'NEWEST' || section.sortBy === 'BESTSELLING')) &&
    new Set(sections.map(section => section.categoryId)).size === sections.length;
  if (!valid) throw new BadRequestException({ code: 'INVALID_REQUEST', message: 'Choose up to eight unique categories with a supported sort order.' });
  return sections.map(section => ({ categoryId: section.categoryId, sortBy: section.sortBy }));
}

@Injectable()
export class HomepageCollectionsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService) {}

  async read(): Promise<HomepageCollectionsConfig> {
    const row = await this.prisma.homepageCollectionConfig.findUnique({ where: { id: CONFIG_ID } });
    return project(row);
  }

  async update(actorId: string, requestId: string, raw: HomepageCollectionsUpdate, idempotencyKey: string): Promise<HomepageCollectionsConfig> {
    const sections = validate(raw);
    const benefits = validateBenefits(raw.benefits);
    const keyHash = digest(idempotencyKey);
    const payloadHash = digest(JSON.stringify({ expectedVersion: raw.expectedVersion, sections, ...(benefits !== undefined ? { benefits } : {}) }));
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064112, 1935892595)`;
      const replay = await tx.homepageCollectionCommand.findUnique({ where: { actorId_keyHash: { actorId, keyHash } } });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This retry key belongs to different homepage settings.' });
        return replay.response as unknown as HomepageCollectionsConfig;
      }

      const current = await tx.homepageCollectionConfig.findUnique({ where: { id: CONFIG_ID } });
      if ((current?.version ?? 0) !== raw.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Homepage settings changed; reload before saving.' });
      if (sections.length) {
        const categories = await tx.category.findMany({ where: { id: { in: sections.map(section => section.categoryId) } }, select: { id: true } });
        if (categories.length !== sections.length) throw new BadRequestException({ code: 'INVALID_CATEGORY', message: 'One or more selected categories no longer exist.' });
      }
      const nextVersion = (current?.version ?? 0) + 1;
      const data = { version: nextVersion, sections: sections as unknown as Prisma.InputJsonValue,
        ...(benefits !== undefined ? { benefits: benefits as unknown as Prisma.InputJsonValue } : {}) };
      // Older clients can still edit carousel order without resetting benefit settings.
      const row = current
        ? await tx.homepageCollectionConfig.update({ where: { id: CONFIG_ID }, data })
        : await tx.homepageCollectionConfig.create({ data: { id: CONFIG_ID, ...data, benefits: (benefits ?? DEFAULT_HOMEPAGE_BENEFITS) as unknown as Prisma.InputJsonValue } });
      const result = project(row);
      await this.audit.record({ actorId, requestId, action: 'storefront.homepage_collections.updated', entityType: 'homepage_collection_config', entityId: CONFIG_ID,
        before: current ? project(current) : project(null), after: result }, tx);
      await tx.homepageCollectionCommand.create({ data: { actorId, keyHash, payloadHash, response: result as unknown as Prisma.InputJsonObject } });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 });
  }
}
