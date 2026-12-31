import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnprocessableEntityException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { CatalogService } from './catalog.service';
import { createPublicCatalogEtag } from './public-catalog-cache.interceptor';

const prisma = new PrismaService();
const catalog = new CatalogService(prisma, new AuditLogService(prisma), new CatalogIdempotencyService(prisma));
const run = randomUUID();
const migration = readFileSync(join(__dirname, '../../../prisma/migrations/20261231160000_category_guides/migration.sql'), 'utf8');

beforeAll(async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  await prisma.$connect();
});
afterAll(() => prisma.$disconnect());

describe('category guides on isolated PostgreSQL', () => {
  it('imports every former anchor in order, follows historical slugs, and never restores removed links on replay', async () => {
    // Independent snapshot of the storefront at 092dda53, confined to the migration test.
    const legacy = [
      ['concealed-cabinet-hinges', 'cabinet-hinge-buying-guide', 0, 'راهنمای خرید لولا گازور'],
      ['concealed-cabinet-hinges', 'how-to-choose-soft-close-cabinet-hinges', 1, 'راهنمای انتخاب لولا آرام‌بند کابینت'],
      ['concealed-cabinet-hinges', 'how-many-hinges-per-cabinet-door', 2, 'برای هر درب کابینت چند لولا لازم است؟'],
      ['concealed-cabinet-hinges', 'overlay-vs-inset-cabinet-hinge', 3, 'تفاوت لولا گازور روکار و توکار'],
      ['concealed-cabinet-hinges', 'how-to-install-concealed-cabinet-hinge', 4, 'روش نصب لولا گازور'],
      ['concealed-cabinet-hinges', 'how-to-adjust-cabinet-hinges', 5, 'روش رگلاژ لولا کابینت'],
      ['concealed-cabinet-hinges', 'cabinet-hinge-door-troubleshooting', 6, 'عیب‌یابی درِ کابینت و لولا'],
      ['drawer-slides', 'drawer-slide-measuring-guide', 0, 'روش اندازه‌گیری ریل کشو'],
      ['drawer-slides', 'ball-bearing-vs-tandem-drawer-slides', 1, 'مقایسه ریل ساچمه‌ای و تاندم'],
      ['drawer-slides', 'drawer-sticking-opening-troubleshooting', 2, 'عیب‌یابی گیرکردن و بازشدن کشو'],
      ['drawer-slides', 'install-undermount-drawer-slides', 3, 'روش نصب ریل مخفی کشو'],
      ['cabinet-legs', 'cabinet-leg-height-toe-kick-installation', 0, 'انتخاب ارتفاع پایه و نصب پاخور کابینت'],
      ['cabinet-legs', 'replace-broken-cabinet-leg', 1, 'تعویض پایه شکسته کابینت'],
      ['adhesives', 'cabinet-mdf-adhesive-guide', 0, 'راهنمای انتخاب چسب MDF و چوب کابینت'],
      ['adhesives', 'instant-123-vs-wood-glue', 1, 'تفاوت چسب ۱۲۳ و چسب چوب'],
      ['adhesives', 'silicone-vs-polyurethane-sealant', 2, 'مقایسه درزگیر سیلیکونی و پلی‌یورتان'],
      ['cabinet-gas-springs', 'cabinet-lift-selection-guide', 0, 'راهنمای انتخاب جک کابینت بالارونده'],
      ['cabinet-drawer-locks', 'replace-cabinet-drawer-lock', 0, 'روش تعویض قفل کمد و کشو'],
      ['cabinet-magnets', 'cabinet-magnet-buying-guide', 0, 'راهنمای انتخاب مگنت کابینت'],
      ['cabinet-magnets', 'linear-vs-butterfly-cabinet-magnet', 1, 'مقایسه مگنت خطی و پروانه‌ای'],
      ['cabinet-magnets', 'push-to-open-cabinet-door-troubleshooting', 2, 'عیب‌یابی درب کابینت فشاری'],
    ] as const;
    const rollback = new Error('roll back temporary migration schema');
    await expect(prisma.$transaction(async tx => {
      await tx.$executeRaw`CREATE SCHEMA guide_migration_test`;
      await tx.$executeRaw`SET LOCAL search_path TO guide_migration_test`;
      await tx.$executeRaw`CREATE TABLE "Category" (id text primary key, slug text unique)`;
      await tx.$executeRaw`CREATE TABLE "BlogPost" (id text primary key, slug text unique)`;
      await tx.$executeRaw`CREATE TABLE "CategorySlugAlias" (slug text primary key, "categoryId" text)`;
      await tx.$executeRaw`CREATE TABLE "BlogPostSlug" (slug text primary key, "postId" text)`;
      for (const [category, post] of legacy) {
        await tx.$executeRaw`INSERT INTO "Category" VALUES (${category}, ${category}) ON CONFLICT DO NOTHING`;
        await tx.$executeRaw`INSERT INTO "BlogPost" VALUES (${post}, ${post})`;
      }
      await tx.$executeRaw`UPDATE "Category" SET slug = 'renamed' WHERE id = 'drawer-slides'`;
      await tx.$executeRaw`INSERT INTO "CategorySlugAlias" VALUES ('drawer-slides', 'drawer-slides')`;
      await tx.$executeRaw`UPDATE "BlogPost" SET slug = 'new-post' WHERE id = 'drawer-slide-measuring-guide'`;
      await tx.$executeRaw`INSERT INTO "BlogPostSlug" VALUES ('drawer-slide-measuring-guide', 'drawer-slide-measuring-guide')`;
      await tx.$executeRawUnsafe(migration);
      const rows = await tx.$queryRaw`SELECT * FROM "CategoryGuide" ORDER BY "categoryId", position`;
      expect(rows).toEqual(legacy.map(([categoryId, postId, position, label]) => ({ categoryId, postId, position, label }))
        .sort((a, b) => a.categoryId.localeCompare(b.categoryId)));
      await tx.$executeRaw`DELETE FROM "CategoryGuide" WHERE "categoryId" = 'drawer-slides'`;
      await tx.$executeRawUnsafe(migration);
      expect(await tx.$queryRaw`SELECT 1 FROM "CategoryGuide"`).toHaveLength(17);
      throw rollback;
    })).rejects.toBe(rollback);
  });

  it('shares live posts across levels and reconciles ordering, publication, title, slug, deletion and cache validators', async () => {
    const author = await prisma.user.create({ data: { mobile: '+989' + run.replace(/\D/gu, '').padEnd(9, '0').slice(0, 9) } });
    const rootSlug = 'root-' + run;
    const childSlug = 'child-' + run;
    const publishedAt = new Date(Date.now() - 10000);
    const post = (slug: string) => prisma.blogPost.create({ data: {
      title: slug, slug: slug + '-' + run, authorId: author.id, excerpt: 'test only', bodyHtml: '<p>fixture</p>', tags: [], status: 'PUBLISHED', publishedAt,
    } });
    try {
      const a = await post('first');
      const b = await post('second');
      const first = { postId: a.id, label: '  متن راهنما  ' };
      const second = { postId: b.id };
      const input = { name: 'Test root', slug: rootSlug, guides: [first], seoIntro: 'معرفی دسته' };
      const root = (await catalog.createCategory(author.id, run, input)).data.category;
      expect((await catalog.createCategory(author.id, run, input)).data.category.id).toBe(root.id);
      const child = (await catalog.createCategory(author.id, randomUUID(), {
        name: 'Test child', slug: childSlug, parentId: root.id, guides: [first, second],
      })).data.category;
      const read = async () => (await catalog.getCategorySeo(childSlug)).data.guides;
      const original = await read();
      expect(original).toEqual([{ slug: a.slug, label: 'متن راهنما' }, { slug: b.slug, label: b.title }]);
      await catalog.updateCategory(author.id, child.id, { guides: [second, first] });
      expect(await read()).toEqual([...original].reverse());
      expect(createPublicCatalogEtag(await read())).not.toEqual(createPublicCatalogEtag(original));
      expect((await catalog.getCategorySeo(rootSlug)).data).toMatchObject({ guides: [original[0]], seoIntro: 'معرفی دسته' });
      await catalog.updateCategory(author.id, child.id, { seoIntro: 'جدید' });
      expect((await catalog.getAdminCategorySeo(child.id)).data.guides.map(row => row.postId)).toEqual([b.id, a.id]);
      const search = async () => (await catalog.categoryGuideOptions({ q: run, page: 1 })).data.items;
      expect(await search()).toHaveLength(2);
      expect((await catalog.categoryGuideOptions({ page: 1 })).data.items.length).toBeGreaterThan(0);
      for (const state of [
        { status: 'DRAFT', publishedAt: null }, { status: 'IN_REVIEW', publishedAt: null },
        { status: 'ARCHIVED', publishedAt }, { status: 'PUBLISHED', publishedAt: new Date(Date.now() + 3600000) },
      ] as const) {
        await prisma.blogPost.update({ where: { id: b.id }, data: state });
        expect(await read()).toEqual([original[0]]);
        expect((await search()).map(row => row.id)).toEqual([a.id]);
        expect((await catalog.getAdminCategorySeo(child.id)).data.guides[0].post).toBeNull();
        await expect(catalog.updateCategory(author.id, root.id, { seoIntro: 'rollback', guides: [second] })).rejects.toBeInstanceOf(UnprocessableEntityException);
      }
      expect((await catalog.getCategorySeo(rootSlug)).data.seoIntro).toBe('معرفی دسته');
      await catalog.updateCategory(author.id, child.id, { guides: [first, second] });
      const changed = await prisma.blogPost.update({ where: { id: b.id }, data: { publishedAt, slug: 'updated-' + run, title: 'عنوان جدید' } });
      expect(await read()).toEqual([original[0], { slug: changed.slug, label: changed.title }]);
      await prisma.blogPost.delete({ where: { id: b.id } });
      expect(await read()).toEqual([original[0]]);
      await expect(catalog.updateCategory(author.id, child.id, { guides: [second] })).rejects.toBeInstanceOf(UnprocessableEntityException);
      await catalog.updateCategory(author.id, child.id, { guides: [] });
      expect(await read()).toEqual([]);
      expect(await prisma.category.findUnique({ where: { id: child.id } })).toMatchObject({ parentId: root.id, slug: childSlug, seoIntro: 'جدید' });
    } finally {
      await prisma.category.deleteMany({ where: { slug: { in: [childSlug, rootSlug] } } });
      await prisma.blogPost.deleteMany({ where: { authorId: author.id } });
      await prisma.auditLog.deleteMany({ where: { actorId: author.id } });
      await prisma.catalogIdempotencyRecord.deleteMany({ where: { actorId: author.id } });
      await prisma.user.delete({ where: { id: author.id } });
    }
  });
});
