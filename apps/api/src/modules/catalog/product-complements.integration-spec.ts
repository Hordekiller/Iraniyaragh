import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { ProductComplementsService } from './product-complements.service';

describe('Complementary catalog products', () => {
  const prisma = new PrismaService();
  const service = new ProductComplementsService(prisma, new CatalogIdempotencyService(prisma), new AuditLogService(prisma));
  const run = randomUUID();
  const actorId = `complements-actor-${run}`;
  const input = ['source', 'first', 'second'].map((name) => ({
    id: `complements-${name}-${run}`, slug: `complements-${name}-${run}`, name,
  }));
  const [source, first, second] = input;
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    await prisma.user.create({ data: { id: actorId, email: `${actorId}@example.test` } });
    await prisma.product.createMany({ data: input.map(product => ({ ...product, status: 'ACTIVE' })) });
  });

  afterAll(async () => {
    if (!connected) return;
    await prisma.auditLog.deleteMany({ where: { actorId } });
    await prisma.catalogIdempotencyRecord.deleteMany({ where: { actorId } });
    await prisma.product.deleteMany({ where: { id: { in: input.map(({ id }) => id) } } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('preserves editor order, atomically replays changes and hides unpublished targets', async () => {
    await expect(service.readPublic(source.slug)).resolves.toEqual([]);
    const change = { expectedVersion: 0, productIds: [second.id, first.id] };
    const [saved, replay] = await Promise.all([
      service.replace(source.id, actorId, 'complements-first', change),
      service.replace(source.id, actorId, 'complements-first', change),
    ]);
    expect(saved).toEqual({ version: 1, items: [second, first] });
    expect(replay).toEqual(saved);
    await expect(service.readPublic(source.slug)).resolves.toEqual([second, first]);
    await expect(service.replace(source.id, actorId, 'complements-stale', { expectedVersion: 0, productIds: [] }))
      .rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    await expect(service.replace(source.id, actorId, 'complements-self', { expectedVersion: 1, productIds: [source.id] }))
      .rejects.toMatchObject({ response: { code: 'VALIDATION_ERROR' } });
    await prisma.product.update({ where: { id: second.id }, data: { status: 'ARCHIVED' } });
    await expect(service.readPublic(source.slug)).resolves.toEqual([first]);
    await expect(service.readAdmin(source.id)).resolves.toEqual(saved);
    await expect(service.replace(source.id, actorId, 'complements-invalid', { expectedVersion: 1, productIds: [second.id] }))
      .rejects.toMatchObject({ response: { code: 'INVALID_REFERENCE' } });
    await expect(service.replace(source.id, actorId, 'complements-clear', { expectedVersion: 1, productIds: [] }))
      .resolves.toEqual({ version: 2, items: [] });
    await expect(service.readPublic(source.slug)).resolves.toEqual([]);
  });
});
