import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';

it('migrates only exact legacy slugs in ordinal order without touching images, grid or prior IDs', async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const db = new PrismaService();
  const migration = readFileSync(resolve(__dirname, '../../../prisma/migrations/20270101160000_homepage_banner_categories/migration.sql'), 'utf8');
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "Category" (id text PRIMARY KEY, slug text UNIQUE) ON COMMIT DROP');
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "HomepageBannerConfig" (id text PRIMARY KEY, "version" int, "updatedAt" timestamp, banners jsonb, "placedBanners" jsonb) ON COMMIT DROP');
      await tx.$executeRaw`INSERT INTO "Category" VALUES ('a','drawer-slides'), ('b','screws-and-wall-plugs-extra')`;
      const placed = [{ id: 'b', placement: 'AFTER_SCREWS', mobileMediaId: 'mobile' }, { id: 'a', placement: 'AFTER_RAILS', desktopMediaId: 'desktop' }];
      const prior = [{ ...placed[1], afterCategoryId: 'existing' }];
      await tx.$executeRaw`INSERT INTO "HomepageBannerConfig" VALUES
        ('one', 1, now(), '[{"id":"grid"}]', ${JSON.stringify(placed)}::jsonb),
        ('two', 4, now(), '[]', ${JSON.stringify(prior)}::jsonb), ('empty', 1, now(), '[]', NULL)`;
      expect(await tx.$executeRawUnsafe(migration)).toBe(1);
      await tx.$executeRaw`UPDATE "Category" SET slug = 'renamed' WHERE id='a'`;
      await tx.$executeRaw`INSERT INTO "Category" VALUES ('other','drawer-slides')`;
      expect(await tx.$executeRawUnsafe(migration)).toBe(0);
      expect(await tx.$queryRaw`SELECT id,version,banners,"placedBanners" FROM "HomepageBannerConfig" ORDER BY id`).toEqual([
        { id: 'empty', version: 1, banners: [], placedBanners: null },
        { id: 'one', version: 2, banners: [{ id: 'grid' }], placedBanners: [placed[0], { ...placed[1], afterCategoryId: 'a' }] },
        { id: 'two', version: 4, banners: [], placedBanners: prior },
      ]);
    });
  } finally { await db.$disconnect(); }
});
