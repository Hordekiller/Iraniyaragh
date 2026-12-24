import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import { CatalogService } from './catalog.service';

describe('staff logistics completeness PostgreSQL filter', () => {
  const prisma = new PrismaService();
  const catalog = new CatalogService(prisma, new AuditLogService(prisma), new CatalogIdempotencyService(prisma));
  const run = `completeness-${randomUUID()}`;
  const measuredAt = new Date('2026-01-01T00:00:00Z');
  const net = { weightGrams: 10, lengthMm: 10, widthMm: 20, heightMm: 30, shippingClass: 'STANDARD' as const, logisticsMeasuredAt: measuredAt };
  const packed = { packingOrientation: 'FIXED' as const, packingStacking: 'SINGLE_LAYER_ONLY' as const, packingMixing: 'DEDICATED' as const, packingMeasuredAt: measuredAt };
  let first = '', second = '';
  function variant(suffix: string) { return { sku: `${run}-${suffix}`, skuKey: `${run}-${suffix}`, salePrice: 100n, combinationSignature: suffix }; }
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    first = (await prisma.product.create({ data: { name: `${run} A`, slug: `${run}-a`, variants: { create: [variant('unmeasured'), { ...variant('net'), ...net }, { ...variant('verified'), ...net, ...packed }, { ...variant('inactive'), status: 'INACTIVE', isActive: false }] } } })).id;
    second = (await prisma.product.create({ data: { name: `${run} B`, slug: `${run}-b`, variants: { create: [{ ...variant('mm-unmeasured'), inventoryUnit: 'MM' }, { ...variant('mm-measured'), inventoryUnit: 'MM', ...net }] } } })).id;
  });
  afterAll(async () => { if (first || second) await prisma.product.deleteMany({ where: { id: { in: [first, second].filter(Boolean) } } }); await prisma.$disconnect(); });
  it('filters distinct products, counts active variants across pages and excludes non-piece packing', async () => {
    const query = { search: run, status: 'DRAFT' as const, sortBy: 'name' as const, sortDir: 'asc' as const, perPage: 1 };
    const logistics = await catalog.listAdminProducts({ ...query, logisticsCompleteness: 'MISSING_LOGISTICS' });
    expect(logistics.data.items.map(item => item.id)).toEqual([first]);
    expect(logistics.data.meta).toMatchObject({ total: 2, pages: 2 });
    expect(logistics.data.logisticsSummary).toEqual({ filter: 'MISSING_LOGISTICS', matchingVariantCount: 2 });
    const packaging = await catalog.listAdminProducts({ ...query, logisticsCompleteness: 'MISSING_PACKING' });
    expect(packaging.data.items.map(item => item.id)).toEqual([first]);
    expect(packaging.data.meta.total).toBe(1);
    expect(packaging.data.logisticsSummary?.matchingVariantCount).toBe(2);
    const either = await catalog.listAdminProducts({ ...query, page: 2, logisticsCompleteness: 'MISSING_EITHER' });
    expect(either.data.items.map(item => item.id)).toEqual([second]);
    expect(either.data.meta.total).toBe(2);
    expect(either.data.logisticsSummary?.matchingVariantCount).toBe(3);
  });
});
