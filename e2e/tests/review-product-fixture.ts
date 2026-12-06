import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

type FixtureDatabase = {
  product: { create(input: { data: {
    name: string; slug: string; status: 'ACTIVE';
    variants: { create: { sku: string; skuKey: string; salePrice: bigint; combinationSignature: string } };
  } }): Promise<unknown>;
    update(input: { where: { slug: string }; data: { status: 'ARCHIVED' } }): Promise<unknown>;
  };
  $disconnect(): Promise<void>;
};

/** Several tests share the demo catalog. Use a separate product for each review test and retry. */
export async function withReviewProductFixture(run: (product: { slug: string; sku: string }) => Promise<void>) {
  const database = new URL(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV !== 'test' || !['localhost', '127.0.0.1'].includes(database.hostname) || !database.pathname.endsWith('_test')) {
    throw new Error('Review browser fixtures require an isolated loopback *_test database.');
  }
  const require = createRequire(resolve(__dirname, '../../apps/api/package.json'));
  const { PrismaClient } = require('@prisma/client') as { PrismaClient: new () => FixtureDatabase };
  const prisma = new PrismaClient();
  const slug = `review-e2e-${randomUUID()}`;
  const sku = slug.toUpperCase();
  try {
    await prisma.product.create({ data: {
      name: 'کالای آزمایشی نظرات', slug, status: 'ACTIVE',
      variants: { create: { sku, skuKey: slug, salePrice: 100000n, combinationSignature: 'review-fixture' } },
    } });
    try {
      await run({ slug, sku });
    } finally {
      await prisma.product.update({ where: { slug }, data: { status: 'ARCHIVED' } });
    }
  } finally { await prisma.$disconnect(); }
}
