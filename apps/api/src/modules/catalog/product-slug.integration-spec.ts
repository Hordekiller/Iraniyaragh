import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { CatalogService } from './catalog.service';

describe('Product URL ownership on PostgreSQL', () => {
  const prefix = `product-url-${randomUUID().slice(0, 8)}`;
  const slug = (name: string) => `${prefix}-${name}`;
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const idempotency = new CatalogIdempotencyService(prisma);
  const catalog = new CatalogService(prisma, audit, idempotency);
  let actorId = '';
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    const suffix = String(parseInt(prefix.slice(-8), 16)).slice(-8).padStart(8, '0');
    actorId = (await prisma.user.create({ data: { mobile: `+9890${suffix}`, status: 'ACTIVE' } })).id;
  });

  afterAll(async () => {
    if (!connected) return;
    const products = { slug: { startsWith: prefix } };
    await prisma.catalogIdempotencyRecord.deleteMany({ where: { actorId } });
    await prisma.auditLog.deleteMany({ where: { actorId } });
    await prisma.productVariant.deleteMany({ where: { product: products } });
    await prisma.product.deleteMany({ where: products });
    if (actorId) await prisma.user.delete({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  function create(name: string, status: 'ACTIVE' | 'DRAFT' = 'ACTIVE') {
    return prisma.product.create({
      data: { name: 'Isolated URL fixture', slug: slug(name), status, seoTitle: 'Unchanged title', description: '<p>Fixture</p>',
        variants: { create: { sku: slug(`sku-${name}`), skuKey: slug(`sku-${name}`).toUpperCase(), salePrice: 125000n, costPrice: 90000n, combinationSignature: 'default' } } },
      include: { variants: true },
    });
  }

  function rename(id: string, name: string, expectedVersion: number, command = name) {
    return catalog.updateProductSlug(actorId, slug(`command-${command}`), id, { slug: slug(name), expectedVersion });
  }

  it('resolves A → B → C directly, preserves product data, replays safely and restores A', async () => {
    const original = await create('a');
    const first = await rename(original.id, 'b', 1);
    await rename(original.id, 'c', 2);
    for (const key of [slug('a'), slug('b'), slug('c'), original.id]) {
      const { data } = await catalog.getPublicProduct(key);
      expect(data.product).toMatchObject({ id: original.id, slug: slug('c') });
    }
    await expect(rename(original.id, 'b', 1)).resolves.toEqual(first);
    await expect(rename(original.id, 'a', 2, 'stale')).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    await expect(rename(original.id, 'c', 3, 'same')).resolves.toMatchObject({ data: { product: { version: 3 } } });
    await expect(rename(original.id, 'a', 3)).resolves.toMatchObject({ data: { product: { slug: slug('a'), version: 4 } } });
    await expect(catalog.getPublicProduct(slug('c'))).resolves.toMatchObject({ data: { product: { slug: slug('a') } } });
    const restored = await prisma.product.findUniqueOrThrow({ where: { id: original.id }, include: { variants: true } });
    expect(restored).toEqual({ ...original, version: 4, updatedAt: restored.updatedAt });
    expect(await prisma.auditLog.count({ where: { entityId: original.id, action: 'catalog.product.slug_updated' } })).toBe(3);
  });

  it('reserves historical URLs against creation, import-style upsert and other renames', async () => {
    const owner = await create('historical');
    const other = await create('other');
    await rename(owner.id, 'current', 1);
    await expect(rename(other.id, 'historical', 1)).rejects.toMatchObject({ response: { code: 'DUPLICATE_SLUG' } });
    await expect(catalog.createProduct(actorId, slug('new-create'), { name: 'Wrong owner', slug: owner.slug })).rejects.toMatchObject({ response: { code: 'DUPLICATE_SLUG' } });
    await expect(prisma.product.upsert({
      where: { slug: owner.slug }, create: { name: 'Wrong owner', slug: owner.slug }, update: { name: 'Wrong owner' },
    })).rejects.toMatchObject({ code: 'P2002' });
    await expect(rename(other.id, 'current', 1)).rejects.toMatchObject({ response: { code: 'DUPLICATE_SLUG' } });
    await expect(catalog.getPublicProduct(owner.slug)).resolves.toMatchObject({ data: { product: { id: owner.id } } });
  });

  it('allows one concurrent update at an expected version', async () => {
    const product = await create('race');
    const results = await Promise.allSettled([rename(product.id, 'race-a', 1), rename(product.id, 'race-b', 1)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { response: { code: 'STALE_VERSION' } } });
    const after = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(after.version).toBe(2);
    expect(await prisma.productUrlKey.count({ where: { productId: product.id } })).toBe(3);
  });

  it.each(['create', 'import'] as const)('shares ownership with a concurrent %s', async (operation) => {
    const owner = await create(`race-${operation}`);
    const name = `race-${operation}-target`;
    const input = { name: 'Isolated URL race fixture', slug: slug(name) };
    const contender = operation === 'create'
      ? catalog.createProduct(actorId, slug('contender'), input)
      : prisma.product.upsert({ where: { slug: input.slug }, create: input, update: { name: input.name } });
    // Upsert intentionally updates a current slug. Start it against its own
    // transaction and assert the database never allocates two owners.
    const results = await Promise.allSettled([rename(owner.id, name, 1), contender]);
    expect(results.some(result => result.status === 'fulfilled')).toBe(true);
    const claimed = await prisma.productUrlKey.findUniqueOrThrow({ where: { key: input.slug }, include: { product: true } });
    expect(claimed.product.slug).toBe(input.slug);
    expect(await prisma.product.count({ where: { slug: input.slug } })).toBe(1);
    if (results[0].status === 'fulfilled') expect(claimed.productId).toBe(owner.id);
  });

  it('rolls back the slug and the new ownership claim when audit fails', async () => {
    const product = await create('rollback');
    const brokenAudit = new AuditLogService(prisma);
    vi.spyOn(brokenAudit, 'record').mockRejectedValueOnce(new Error('Synthetic audit failure'));
    const service = new CatalogService(prisma, brokenAudit, idempotency);
    const input = { slug: slug('rolled-back'), expectedVersion: 1 };
    const key = slug('rollback-command');
    await expect(service.updateProductSlug(actorId, key, product.id, input)).rejects.toThrow('Synthetic audit failure');
    await expect(prisma.productUrlKey.findUnique({ where: { key: input.slug } })).resolves.toBeNull();
    await expect(prisma.product.findUnique({ where: { id: product.id } })).resolves.toMatchObject({ slug: product.slug, version: 1 });
    await expect(catalog.updateProductSlug(actorId, key, product.id, input)).resolves.toMatchObject({ data: { product: { slug: input.slug } } });
  });

  it('keeps draft and archived historical URLs private', async () => {
    const product = await create('private', 'DRAFT');
    await rename(product.id, 'still-private', 1);
    for (const status of ['DRAFT', 'ARCHIVED'] as const) {
      await prisma.product.update({ where: { id: product.id }, data: { status } });
      for (const key of [product.id, product.slug, slug('still-private')]) {
        await expect(catalog.getPublicProduct(key)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      }
    }
  });
});
