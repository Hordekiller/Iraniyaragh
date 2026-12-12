import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { CommerceAlertsService } from './commerce-alerts.service';

describe('Opt-in in-app commerce alerts', () => {
  const prisma = new PrismaService();
  const service = new CommerceAlertsService(prisma, new AuditLogService(prisma), new CatalogIdempotencyService(prisma));
  const run = randomUUID().replaceAll('-', '');
  const owner = `crm-owner-${run}`, staff = `crm-staff-${run}`, other = `crm-other-${run}`;
  const product = `crm-product-${run}`, variant = `crm-variant-${run}`;
  const warehouse = `crm-warehouse-${run}`, location = `crm-location-${run}`;
  let connected = false;
  let customerId = '';

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    await prisma.user.createMany({ data: [owner, staff, other].map(id => ({ id, email: `${id}@example.test`, status: 'ACTIVE' })) });
    customerId = (await prisma.customer.create({ data: {
      userId: owner, mobile: `+989${(BigInt(`0x${run}`) % 1000000000n).toString().padStart(9, '0')}`,
    } })).id;
    await prisma.product.create({ data: { id: product, slug: product, name: 'Isolated stock alert item', status: 'ACTIVE',
      variants: { create: { id: variant, sku: variant.toUpperCase(), skuKey: variant.toUpperCase(), combinationSignature: 'default', salePrice: 1000n } },
    } });
    await prisma.warehouse.create({ data: { id: warehouse, code: warehouse, name: 'Test alerts warehouse',
      locations: { create: { id: location, code: 'ALERT' } },
    } });
  });

  afterAll(async () => {
    if (!connected) return;
    await prisma.auditLog.deleteMany({ where: { actorId: staff } });
    await prisma.commerceAlertSettings.deleteMany({ where: { id: 'commerce' } });
    await prisma.cart.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.warehouse.deleteMany({ where: { id: warehouse } });
    await prisma.product.deleteMany({ where: { id: product } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, staff, other] } } });
    await prisma.$disconnect();
  });

  it('defers campaigns until configured, sends once per trigger, and keeps an opted-out cart silent', async () => {
    expect(await service.dispatch()).toBe(0);
    await expect(service.setWatch(owner, variant, 'PRICE', true, 'watch-before-config'))
      .rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    await service.updateSettings(staff, 'alert-settings-key', {
      expectedVersion: 0, stockEnabled: true, priceEnabled: true, cartDelayMinutes: 60,
    });
    await service.setWatch(owner, variant, 'STOCK', true, 'stock-watch-key');
    await service.setWatch(owner, variant, 'PRICE', true, 'price-watch-key');
    await expect(service.preferences(other)).resolves.toMatchObject({ watches: [], cart: false });

    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await prisma.cart.create({ data: { customerId, updatedAt: past, items: { create: { variantId: variant, quantity: 1 } } } });
    expect(await service.dispatch()).toBe(0);
    await service.setCart(owner, true, 'cart-opt-in-key');
    await prisma.productVariant.update({ where: { id: variant }, data: { salePrice: 900n } });
    await prisma.inventoryBalance.create({ data: { warehouseId: warehouse, locationId: location, variantId: variant, available: 1, onHand: 1 } });
    expect(await service.dispatch()).toBe(3);
    expect(await service.dispatch()).toBe(0);

    const inbox = await prisma.inAppNotification.findMany({ where: { userId: owner }, orderBy: { kind: 'asc' }, select: { kind: true, href: true } });
    expect(inbox).toEqual([
      { kind: 'COMMERCE_CART', href: '/cart' },
      { kind: 'COMMERCE_PRICE', href: `/products/${product}` },
      { kind: 'COMMERCE_STOCK', href: `/products/${product}` },
    ]);
    expect(await prisma.inAppNotification.count({ where: { userId: other } })).toBe(0);
    expect((await service.preferences(owner)).watches).toEqual([]);
  });
});
