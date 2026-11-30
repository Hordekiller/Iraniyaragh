import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { SeoAuditService } from './seo-audit.service';
import { SeoBulkService } from './seo-bulk.service';
import { SeoPagesService } from './seo-pages.service';

describe.sequential('SEO manager on isolated PostgreSQL', () => {
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const pages = new SeoPagesService(prisma, audit, new ConfigService({ PUBLIC_MEDIA_ORIGIN: 'https://media.example.com/products' }));
  const bulk = new SeoBulkService(prisma, audit, new CatalogIdempotencyService(prisma));
  const issues = new SeoAuditService(prisma);
  const run = randomUUID().replaceAll('-', '').slice(0, 12);
  const slugPrefix = `seo-integration-${run}`;
  let actorId = '';
  let firstId = '';
  let secondId = '';

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    if (await prisma.seoPage.findUnique({ where: { key: 'contact' } })) throw new Error('The isolated test database already contains a contact SEO override.');
    actorId = (await prisma.user.create({ data: { mobile: `+98913${run.replace(/\D/gu, '3').slice(0, 7)}`, firstName: 'SEO', lastName: 'Test' } })).id;
    firstId = (await prisma.category.create({ data: { name: 'لولا', slug: `${slugPrefix}-one`, seoTitle: 'كابينت يراق' } })).id;
    secondId = (await prisma.category.create({ data: { name: 'ریل', slug: `${slugPrefix}-two`, seoTitle: 'کابینت یراق' } })).id;
  });

  afterAll(async () => {
    if (actorId) await prisma.seoPage.deleteMany({ where: { key: 'contact' } });
    await prisma.catalogIdempotencyRecord.deleteMany({ where: { actorId } });
    await prisma.auditLog.deleteMany({ where: { actorId } });
    await prisma.category.deleteMany({ where: { id: { in: [firstId, secondId] } } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('finds Persian/Arabic normalized duplicate titles using bounded SQL', async () => {
    const result = await issues.list({ kind: 'categories', issue: 'duplicate_title', page: 1, perPage: 10, search: slugPrefix });
    // Search is by human-readable name, so use the regular unfiltered result below.
    expect(result.data.items).toHaveLength(0);
    const all = await issues.list({ kind: 'categories', issue: 'duplicate_title', page: 1, perPage: 10 });
    expect(all.data.items.map(item => item.id)).toEqual(expect.arrayContaining([firstId, secondId]));
  });

  it('applies only approved bulk fields and rejects stale previews', async () => {
    const input = { kind: 'categories' as const, mode: 'generate' as const, ids: [firstId, secondId], fields: ['seoDescription' as const] };
    const preview = (await bulk.preview(input)).data;
    expect(preview.changedCount).toBe(2);
    await expect(bulk.apply(actorId, `seo-${run}-stale`, { ...input, previewDigest: '0'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    const result = await bulk.apply(actorId, `seo-${run}-apply`, { ...input, previewDigest: preview.previewDigest });
    expect(result.data.appliedCount).toBe(2);
    expect((await prisma.category.findUniqueOrThrow({ where: { id: firstId } })).seoTitle).toBe('كابينت يراق');
    expect((await bulk.apply(actorId, `seo-${run}-apply`, { ...input, previewDigest: preview.previewDigest })).data.appliedCount).toBe(2);
  });

  it('version-protects fixed-page metadata without changing route indexing', async () => {
    const created = await pages.update(actorId, 'contact', { expectedVersion: 0, seoTitle: 'تماس با ایرانی یراق' });
    expect(created.data.page.version).toBe(1);
    expect((await pages.getPublic('contact')).data.seoTitle).toBe('تماس با ایرانی یراق');
    await expect(pages.update(actorId, 'contact', { expectedVersion: 0, seoTitle: 'قدیمی' })).rejects.toMatchObject({ status: 409 });
    await expect(pages.update(actorId, 'checkout', { expectedVersion: 0, seoTitle: 'خصوصی' })).rejects.toMatchObject({ status: 404 });
  });
});
