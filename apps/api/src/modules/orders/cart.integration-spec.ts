import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import {
  EMPTY_AXIS_SIGNATURE,
  canonicalizeSku,
  combinationSignature,
} from '../catalog/variant-identifiers';
import { CartService } from './cart.service';
import { CustomerProjectsService } from './customer-projects.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';

describe.sequential('CartService database integration', () => {
  const runId = randomUUID().replaceAll('-', '').slice(0, 20);
  const userId = `cart_user_${runId}`;
  const customerId = `cart_customer_${runId}`;
  const otherUserId = `cart_other_user_${runId}`;
  const otherCustomerId = `cart_other_customer_${runId}`;
  const reorderSourceId = `cart_reorder_source_${runId}`;
  const warehouseId = `cart_reorder_warehouse_${runId}`;
  const locationId = `cart_reorder_location_${runId}`;
  const productId = `cart_product_${runId}`;
  const variantIds = Array.from(
    { length: 102 },
    (_, index) => `cart_variant_${index}_${runId}`,
  );
  const prisma = new PrismaService();
  const cart = new CartService(prisma);
  const projects = new CustomerProjectsService(prisma, new CatalogIdempotencyService(prisma));
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({
      databaseUrl: process.env.DATABASE_URL,
      nodeEnvironment: process.env.NODE_ENV,
    });
    await prisma.$connect();
    connected = true;

    await prisma.user.create({
      data: {
        id: userId,
        email: `cart-${runId}@example.test`,
        status: 'ACTIVE',
        isEmailVerified: true,
        createdAt: new Date(Date.now() - 60_000),
        emailVerifiedAt: new Date(),
      },
    });
    await prisma.customer.create({
      data: {
        id: customerId,
        userId,
        mobile: `+989${numericSuffix(runId)}`,
      },
    });
    await prisma.user.create({
      data: { id: otherUserId, email: `cart-other-${runId}@example.test`, status: 'ACTIVE', isEmailVerified: true, createdAt: new Date(Date.now() - 60_000), emailVerifiedAt: new Date() },
    });
    await prisma.customer.create({
      data: { id: otherCustomerId, userId: otherUserId, mobile: `+989${numericSuffix(randomUUID())}` },
    });
    await prisma.product.create({
      data: {
        id: productId,
        name: 'مجموعه ابزار آزمون یکپارچگی سبد',
        slug: `cart-integration-${runId}`,
        status: 'ACTIVE',
      },
    });
    await prisma.productVariant.createMany({
      data: variantIds.map((id, index) => {
        const sku = `CART-${index}-${runId}`;
        return {
          id,
          productId,
          sku,
          skuKey: canonicalizeSku(sku),
          combinationSignature:
            index === 0
              ? EMPTY_AXIS_SIGNATURE
              : combinationSignature([
                  {
                    attributeId: 'cart-integration-axis',
                    optionId: `cart-integration-option-${index}`,
                  },
                ]),
          title: `ابزار آزمون شماره ${index + 1}`,
          costPrice: 8_000_000n + BigInt(index),
          salePrice: 10_000_000n + BigInt(index),
          status: 'ACTIVE' as const,
          isActive: true,
        };
      }),
    });
  });

  beforeEach(async () => {
    await resetCartState();
  });

  afterAll(async () => {
    if (!connected) return;
    await resetCartState();
    await prisma.customerProjectList.deleteMany({ where: { customerId } });
    await prisma.order.deleteMany({ where: { id: reorderSourceId } });
    await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    await prisma.productVariant.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.customer.deleteMany({ where: { id: { in: [customerId, otherCustomerId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
    await prisma.$disconnect();
  });

  it('keeps an empty read side-effect free', async () => {
    const first = await cart.getForUser(userId);
    const second = await cart.getForUser(userId);

    expect(first.data.cart).toMatchObject({
      id: null,
      version: 0,
      lines: [],
      updatedAt: null,
    });
    expect(second.data.cart).toMatchObject({ id: null, version: 0 });
    await expect(prisma.cart.count({ where: { customerId } })).resolves.toBe(0);
  });

  it('applies one mutation for concurrent retries with the same key', async () => {
    const input = { variantId: variantIds[0], quantity: 1 };

    const [first, second] = await Promise.all([
      cart.addForUser(userId, input, `same-key-${runId}`),
      cart.addForUser(userId, input, `same-key-${runId}`),
    ]);

    expect(first).toEqual(second);
    const storedCart = await prisma.cart.findUniqueOrThrow({
      where: { customerId },
      include: { items: true, mutations: true },
    });
    expect(storedCart.items).toEqual([
      expect.objectContaining({ variantId: variantIds[0], quantity: 1 }),
    ]);
    expect(storedCart.mutations).toHaveLength(1);
    expect(storedCart.mutations[0]).toMatchObject({
      idempotencyKey: null,
      scope: 'cart.add:/api/v1/cart/lines',
    });
    expect(storedCart.mutations[0].keyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reorders owned lines once under concurrent retries and rolls back an unavailable order', async () => {
    await prisma.warehouse.create({
      data: {
        id: warehouseId,
        code: warehouseId,
        name: 'Test reorder warehouse',
        locations: { create: { id: locationId, code: 'REORDER', name: 'Test location' } },
      },
    });
    await prisma.inventoryBalance.createMany({
      data: variantIds.slice(0, 2).map(variantId => ({
        warehouseId, locationId, variantId, onHand: 10, available: 10,
      })),
    });
    await prisma.order.create({
      data: {
        id: reorderSourceId,
        number: reorderSourceId,
        customerId,
        status: 'PAID',
        subtotal: 400n,
        grandTotal: 400n,
        addressSnapshot: {},
        shippingMethod: 'test',
        shippingMethodTitle: 'Test shipping',
        shippingPolicyRevision: 'test',
        pricePolicyRevision: 'test',
        reservationExpiresAt: new Date(),
        items: { create: variantIds.slice(0, 2).map((variantId, ordinal) => ({
          sku: `source-${ordinal}`, title: 'Test item', productTitle: 'Test product',
          variantId, ordinal, quantity: 2, unitPrice: 100n, total: 200n,
        })) },
      },
    });
    await seedCart([{ variantId: variantIds[0], quantity: 1 }]);
    const idempotencyKey = `reorder-${runId}`;
    const [first, retry] = await Promise.all([
      cart.reorderForUser(userId, reorderSourceId, idempotencyKey),
      cart.reorderForUser(userId, reorderSourceId, idempotencyKey),
    ]);
    expect(retry).toEqual(first);
    expect(first.data.cart.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ variantId: variantIds[0], quantity: 3, unitPrice: { amount: '10000000', currency: 'IRR' } }),
      expect.objectContaining({ variantId: variantIds[1], quantity: 2, unitPrice: { amount: '10000001', currency: 'IRR' } }),
    ]));
    await expect(cart.reorderForUser(userId, 'different-order', idempotencyKey))
      .rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(cart.reorderForUser(userId, 'different-order', `missing-${runId}`))
      .rejects.toMatchObject({ response: { code: 'ORDER_NOT_FOUND' } });
    await prisma.inventoryBalance.updateMany({
      where: { locationId, variantId: variantIds[1] }, data: { onHand: 3, available: 3 },
    });
    await expect(cart.reorderForUser(userId, reorderSourceId, `short-${runId}`))
      .rejects.toMatchObject({ response: { code: 'INSUFFICIENT_STOCK' } });
    const afterFailure = await cart.getForUser(userId);
    expect(afterFailure.data.cart.version).toBe(first.data.cart.version);
    expect(afterFailure.data.cart.lines.map(line => line.quantity)).toEqual([3, 2]);
    await expect(prisma.order.findUniqueOrThrow({ where: { id: reorderSourceId }, select: { status: true, grandTotal: true } }))
      .resolves.toEqual({ status: 'PAID', grandTotal: 400n });
  });

  it('creates, versions and atomically adds only an owned project list', async () => {
    const warehouse = await prisma.warehouse.upsert({
      where: { id: warehouseId },
      create: { id: warehouseId, code: warehouseId, name: 'Test cart warehouse' },
      update: {},
    });
    await prisma.warehouseLocation.upsert({
      where: { id: locationId },
      create: { id: locationId, warehouseId: warehouse.id, code: 'REORDER', name: 'Test location' },
      update: {},
    });
    await prisma.inventoryBalance.upsert({
      where: { warehouseId_locationId_variantId: { warehouseId, locationId, variantId: variantIds[0] } },
      create: { warehouseId, locationId, variantId: variantIds[0], onHand: 10, available: 10 },
      update: { onHand: 10, available: 10 },
    });
    await seedCart([{ variantId: variantIds[0], quantity: 1 }]);
    const stored = await cart.getForUser(userId);
    const input = { title: 'Test project', cartVersion: stored.data.cart.version };
    const saveKey = `project-save-${runId}`;
    const [saved, replay] = await Promise.all([projects.save(userId, saveKey, input), projects.save(userId, saveKey, input)]);
    expect(replay).toEqual(saved);
    expect(saved.items).toMatchObject([{ variantId: variantIds[0], quantity: 1 }]);
    await expect(projects.list(userId)).resolves.toEqual([saved]);
    await expect(projects.list('unknown-user')).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    const updated = await projects.update(userId, saved.id, `project-edit-${runId}`, {
      expectedVersion: saved.version, title: 'Test project renamed', items: [{ variantId: variantIds[0], quantity: 2 }],
    });
    await expect(cart.addProjectForUser(userId, saved.id, saved.version, `project-stale-${runId}`))
      .rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    await expect(projects.duplicate(userId, saved.id, `project-copy-stale-${runId}`, { title: 'Copy', expectedVersion: saved.version }))
      .rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    const duplicateInput = { title: 'Copy of the project', expectedVersion: updated.version };
    const duplicateKey = `project-duplicate-${runId}`;
    const [duplicate, duplicateReplay] = await Promise.all([
      projects.duplicate(userId, saved.id, duplicateKey, duplicateInput),
      projects.duplicate(userId, saved.id, duplicateKey, duplicateInput),
    ]);
    expect(duplicate).toMatchObject({ title: duplicateInput.title, version: 1, items: updated.items });
    expect(duplicate.id).not.toBe(saved.id);
    expect(duplicateReplay).toEqual(duplicate);
    await expect(projects.duplicate(userId, saved.id, duplicateKey, { ...duplicateInput, title: 'Another title' }))
      .rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(projects.duplicate(otherUserId, saved.id, `project-copy-denied-${runId}`, duplicateInput))
      .rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    expect((await cart.getForUser(userId)).data.cart).toMatchObject({
      id: stored.data.cart.id, version: stored.data.cart.version, lines: stored.data.cart.lines, updatedAt: stored.data.cart.updatedAt,
    });
    const copyKey = `project-cart-${runId}`;
    const [copied, repeated] = await Promise.all([
      cart.addProjectForUser(userId, saved.id, updated.version, copyKey),
      cart.addProjectForUser(userId, saved.id, updated.version, copyKey),
    ]);
    expect(copied.data.cart.lines).toMatchObject([{ variantId: variantIds[0], quantity: 3 }]);
    expect(repeated).toEqual(copied);
    await expect(projects.remove(userId, saved.id, `project-delete-${runId}`, updated.version)).resolves.toEqual({ id: saved.id });
    await expect(projects.list(userId)).resolves.toEqual([duplicate]);
    await expect(projects.remove(userId, duplicate.id, `project-delete-copy-${runId}`, duplicate.version)).resolves.toEqual({ id: duplicate.id });
    await expect(projects.list(userId)).resolves.toEqual([]);
  });

  it('reviews a trade bulk order, refuses stale and partial baskets, and commits once on retry', async () => {
    const known = { sku: `CART-0-${runId}`, quantity: 2 };
    const second = { sku: `CART-2-${runId}`, quantity: 1 };
    const input = { lines: [known, second] };
    await expect(cart.previewTradeQuickOrder(userId, input)).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    await prisma.customerTradeAccount.create({ data: { customerId, businessName: 'Bulk checkout test', status: 'APPROVED' } });
    try {
      await prisma.warehouse.upsert({ where: { id: warehouseId },
        create: { id: warehouseId, code: warehouseId, name: 'Test warehouse' }, update: {} });
      await prisma.warehouseLocation.upsert({ where: { id: locationId },
        create: { id: locationId, warehouseId, code: 'REORDER', name: 'Test location' }, update: {} });
      for (const variantId of [variantIds[0]!, variantIds[2]!]) {
        await prisma.inventoryBalance.upsert({ where: { warehouseId_locationId_variantId: { warehouseId, locationId, variantId } },
          create: { warehouseId, locationId, variantId, onHand: 5, available: 5 }, update: { onHand: 5, available: 5 } });
      }
      const rejected = (await cart.previewTradeQuickOrder(userId, { lines: [known, { sku: 'MISSING-TRADE-SKU', quantity: 1 }] })).data;
      expect(rejected).toMatchObject({ previewKey: null, lines: [{ status: 'READY' }, { status: 'SKU_UNAVAILABLE' }] });
      expect(await prisma.cart.count({ where: { customerId } })).toBe(0);
      const review = (await cart.previewTradeQuickOrder(userId, input)).data;
      expect(review.lines).toMatchObject([{ status: 'READY', projectedLineTotal: { amount: '20000000' } }, { status: 'READY' }]);
      expect(review.previewKey).toMatch(/^[a-f0-9]{64}$/u);
      const variantId = variantIds[2]!;
      const location = { warehouseId_locationId_variantId: { warehouseId, locationId, variantId } };
      await prisma.inventoryBalance.update({ where: location, data: { onHand: 0, available: 0 } });
      await expect(cart.addTradeQuickOrder(userId, { ...input, previewKey: review.previewKey! }, `bulk-stale-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect(await prisma.cart.count({ where: { customerId } })).toBe(0);
      await prisma.inventoryBalance.update({ where: location, data: { onHand: 5, available: 5 } });
      const refreshed = (await cart.previewTradeQuickOrder(userId, input)).data;
      const command = { ...input, previewKey: refreshed.previewKey! };
      const key = `trade-bulk-${runId}`;
      const first = await cart.addTradeQuickOrder(userId, command, key);
      expect(await cart.addTradeQuickOrder(userId, command, key)).toEqual(first);
      expect((await cart.getForUser(userId)).data.cart.lines).toMatchObject([
        { variantId: variantIds[0], quantity: 2 }, { variantId: variantIds[2], quantity: 1 },
      ]);
      await prisma.customerTradeAccount.update({ where: { customerId }, data: { status: 'REVOKED' } });
      await expect(cart.addTradeQuickOrder(userId, command, key)).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
    } finally {
      await prisma.customerTradeAccount.delete({ where: { customerId } });
    }
  });

  it('prices complete sets read-only, rejects stale evidence and commits once under competing additions', async () => {
    const bundleId = `cart_bundle_${runId}`;
    const legacyPromotionId = `cart_legacy_coupon_${runId}`;
    const legacyCode = `BUNDLE${runId.toUpperCase()}`;
    const variantA = variantIds[0]!;
    const variantB = variantIds[1]!;
    const forgedPreview = 'a'.repeat(64);
    await prisma.warehouse.upsert({ where: { id: warehouseId },
      create: { id: warehouseId, code: warehouseId, name: 'Bundle test warehouse' }, update: {} });
    await prisma.warehouseLocation.upsert({ where: { id: locationId },
      create: { id: locationId, warehouseId, code: 'REORDER', name: 'Test location' }, update: {} });
    for (const variantId of [variantA, variantB]) {
      await prisma.inventoryBalance.upsert({ where: { warehouseId_locationId_variantId: { warehouseId, locationId, variantId } },
        create: { warehouseId, locationId, variantId, onHand: 2, available: 2 }, update: { onHand: 2, available: 2 } });
    }
    await prisma.promotion.create({ data: {
      id: bundleId, name: 'Isolated test bundle', kind: 'FIXED_BUNDLE_PRICE', mode: 'AUTOMATIC',
      amount: 20_000_001n, stackable: true, bundleComponents: [{ variantId: variantA, quantity: 1 }, { variantId: variantB, quantity: 1 }],
    } });
    try {
      vi.stubEnv('PUBLIC_BUNDLE_PROMOTION_IDS', '');
      expect(await cart.listPublicBundlesForUser(userId)).toEqual({ data: { items: [] } });
      await expect(cart.previewPublicBundleForUser(userId, bundleId, 1)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      await expect(cart.addPublicBundleForUser(userId, bundleId, 1, forgedPreview, `bundle-off-${runId}`))
        .rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      vi.stubEnv('PUBLIC_BUNDLE_PROMOTION_IDS', bundleId);
      expect(await cart.listPublicBundlesForUser(userId)).toEqual({ data: { items: [] } });
      await expect(cart.previewPublicBundleForUser(userId, bundleId, 1)).rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await expect(cart.addPublicBundleForUser(userId, bundleId, 1, forgedPreview, `bundle-no-discount-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await expect(prisma.cart.count({ where: { customerId } })).resolves.toBe(0);
      await expect(prisma.cartMutation.count({ where: { customerId } })).resolves.toBe(0);

      await prisma.promotion.update({ where: { id: bundleId }, data: { amount: 15_000_000n, version: { increment: 1 } } });
      await expect(cart.previewPublicBundleForUser(userId, bundleId, 1)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      const listed = await cart.listPublicBundlesForUser(userId);
      expect(listed.data.items).toEqual([expect.objectContaining({
        promotionId: bundleId, promotionVersion: 2, name: 'Isolated test bundle',
        components: [expect.objectContaining({ variantId: variantA, quantity: 1 }), expect.objectContaining({ variantId: variantB, quantity: 1 })],
      })]);
      expect(listed.data.items[0]).not.toHaveProperty('previewKey');
      expect(listed.data.items[0]).not.toHaveProperty('promotion');
      const { data: initial } = await cart.previewPublicBundleForUser(userId, bundleId, 2);
      expect(initial).toMatchObject({ cartVersion: 0, itemSubtotal: { amount: '20000001' }, addedBundleDiscount: { amount: '5000001' },
        promotion: { payable: { amount: '15000000' } } });
      expect(await cart.previewPublicBundleForUser(userId, bundleId, 2)).toEqual({ data: initial });
      const another = (await cart.previewPublicBundleForUser(otherUserId, bundleId, 2)).data;
      expect(another.previewKey).not.toEqual(initial.previewKey);
      await expect(cart.addPublicBundleForUser(otherUserId, bundleId, 2, initial.previewKey, `foreign-preview-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await expect(prisma.cart.count({ where: { customerId: otherCustomerId } })).resolves.toBe(0);

      await prisma.productVariant.update({ where: { id: variantA }, data: { salePrice: 10_000_001n } });
      await expect(cart.addPublicBundleForUser(userId, bundleId, 2, initial.previewKey, `stale-price-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await prisma.productVariant.update({ where: { id: variantA }, data: { salePrice: 10_000_000n } });
      const locationKey = { warehouseId_locationId_variantId: { warehouseId, locationId, variantId: variantB } };
      await prisma.inventoryBalance.update({ where: locationKey, data: { onHand: 3, available: 3 } });
      await expect(cart.addPublicBundleForUser(userId, bundleId, 2, initial.previewKey, `stale-stock-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await prisma.inventoryBalance.update({ where: locationKey, data: { onHand: 2, available: 2 } });
      await expect(prisma.cart.count({ where: { customerId } })).resolves.toBe(0);
      await expect(prisma.cartMutation.count({ where: { customerId } })).resolves.toBe(0);

      await cart.addForUser(userId, { variantId: variantA, quantity: 1 }, `existing-cart-${runId}`);
      await expect(cart.addPublicBundleForUser(userId, bundleId, 2, initial.previewKey, `stale-cart-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect((await cart.getForUser(userId)).data.cart.lines).toMatchObject([{ variantId: variantA, quantity: 1 }]);

      // Ordinary legacy coupon (no welcome issuance metadata), exactly as the
      // checkout engine already prices stored cart coupon intent.
      await prisma.promotion.create({ data: {
        id: legacyPromotionId, name: 'Isolated legacy coupon', mode: 'COUPON', kind: 'FIXED_CART',
        amount: 1_000n, stackable: true, priority: 200,
      } });
      await prisma.coupon.create({ data: { promotionId: legacyPromotionId, code: legacyCode } });
      const existing = await prisma.cart.findUniqueOrThrow({ where: { customerId } });
      await prisma.cartCouponIntent.create({ data: { cartId: existing.id, code: legacyCode } });
      const couponReview = (await cart.previewPublicBundleForUser(userId, bundleId, 2)).data;
      expect(couponReview.promotion).toMatchObject({ couponCode: legacyCode, couponError: null });
      expect(couponReview.promotion.applied).toContainEqual(expect.objectContaining({
        promotionId: legacyPromotionId, discount: { amount: '1000', currency: 'IRR' },
      }));
      await prisma.coupon.update({ where: { code: legacyCode }, data: { isActive: false } });
      await expect(cart.addPublicBundleForUser(userId, bundleId, 2, couponReview.previewKey, `stale-legacy-coupon-${runId}`))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect((await cart.getForUser(userId)).data.cart.lines).toMatchObject([{ variantId: variantA, quantity: 1 }]);
      await prisma.coupon.update({ where: { code: legacyCode }, data: { isActive: true } });
      const currentCouponReview = (await cart.previewPublicBundleForUser(userId, bundleId, 2)).data;
      const couponCommit = await cart.addPublicBundleForUser(userId, bundleId, 2, currentCouponReview.previewKey, `legacy-coupon-add-${runId}`);
      expect(couponCommit.data.cart.promotion).toEqual(currentCouponReview.promotion);
      expect(couponCommit.data.cart.lines.map(line => line.quantity)).toEqual([2, 1]);
      await expect(prisma.coupon.findUniqueOrThrow({ where: { code: legacyCode }, select: { usedCount: true } }))
        .resolves.toEqual({ usedCount: 0 });
      await resetCartState();

      const review = (await cart.previewPublicBundleForUser(userId, bundleId, 2)).data;
      const key = `bundle-same-${runId}`;
      const [first, duplicate] = await Promise.all([
        cart.addPublicBundleForUser(userId, bundleId, 2, review.previewKey, key),
        cart.addPublicBundleForUser(userId, bundleId, 2, review.previewKey, key),
      ]);
      expect(duplicate).toEqual(first);
      expect(first.data.cart.promotion?.applied).toContainEqual(expect.objectContaining({
        promotionId: bundleId, discount: { amount: '5000001', currency: 'IRR' },
      }));
      expect(first.data.cart.lines.map(line => line.quantity)).toEqual([1, 1]);
      await expect(prisma.cartMutation.count({ where: { customerId } })).resolves.toBe(1);

      await prisma.customer.update({ where: { id: customerId }, data: { status: 'INACTIVE', deactivatedAt: new Date() } });
      try {
        await expect(cart.previewPublicBundleForUser(userId, bundleId, 2)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
        await expect(cart.addPublicBundleForUser(userId, bundleId, 2, review.previewKey, key))
          .rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
        await expect(prisma.cartMutation.count({ where: { customerId } })).resolves.toBe(1);
      } finally {
        await prisma.customer.update({ where: { id: customerId }, data: { status: 'ACTIVE', deactivatedAt: null } });
      }
      expect(await cart.addPublicBundleForUser(userId, bundleId, 2, review.previewKey, key)).toEqual(first);
      const next = (await cart.previewPublicBundleForUser(userId, bundleId, 2)).data;
      expect(next.previewKey).not.toEqual(review.previewKey);
      await expect(cart.addPublicBundleForUser(userId, bundleId, 2, next.previewKey, key))
        .rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
      const results = await Promise.allSettled([
        cart.addPublicBundleForUser(userId, bundleId, 2, next.previewKey, `bundle-stock-a-${runId}`),
        cart.addPublicBundleForUser(userId, bundleId, 2, next.previewKey, `bundle-stock-b-${runId}`),
      ]);
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter(result => result.status === 'rejected')).toMatchObject([
        { reason: { response: { code: 'QUOTE_CHANGED' } } },
      ]);
      const stored = await prisma.cart.findUniqueOrThrow({ where: { customerId }, include: { items: true, mutations: true } });
      expect(stored.items.map(item => item.quantity)).toEqual([2, 2]);
      expect(stored.version).toBe(first.data.cart.version + 1);
      expect(stored.mutations).toHaveLength(2);
      expect(await cart.listPublicBundlesForUser(userId)).toEqual({ data: { items: [] } });
      await expect(prisma.promotion.findUniqueOrThrow({ where: { id: bundleId }, select: { usedCount: true } }))
        .resolves.toEqual({ usedCount: 0 });
    } finally {
      vi.unstubAllEnvs();
      await prisma.productVariant.update({ where: { id: variantA }, data: { salePrice: 10_000_000n } });
      await prisma.coupon.deleteMany({ where: { promotionId: legacyPromotionId } });
      await prisma.promotion.deleteMany({ where: { id: legacyPromotionId } });
      await prisma.promotion.delete({ where: { id: bundleId } });
    }
  });

  it('does not lose concurrent additions with distinct keys', async () => {
    await Promise.all([
      cart.addForUser(
        userId,
        { variantId: variantIds[0], quantity: 2 },
        `quantity-a-${runId}`,
      ),
      cart.addForUser(
        userId,
        { variantId: variantIds[0], quantity: 3 },
        `quantity-b-${runId}`,
      ),
    ]);

    const storedLine = await prisma.cartItem.findFirstOrThrow({
      where: { cart: { customerId }, variantId: variantIds[0] },
    });
    expect(storedLine.quantity).toBe(5);
  });

  it('stores the same opaque key independently per operation scope', async () => {
    const sharedKey = `shared-scope-${runId}`;

    await cart.addForUser(
      userId,
      { variantId: variantIds[0], quantity: 1 },
      sharedKey,
    );
    await cart.setForUser(userId, variantIds[0], 4, sharedKey);

    const mutations = await prisma.cartMutation.findMany({
      where: { customerId },
      select: { keyHash: true, scope: true },
      orderBy: { scope: 'asc' },
    });
    expect(mutations).toEqual([
      {
        keyHash: mutations[0]?.keyHash,
        scope: 'cart.add:/api/v1/cart/lines',
      },
      {
        keyHash: mutations[0]?.keyHash,
        scope: 'cart.set:/api/v1/cart/lines/:variantId',
      },
    ]);
    expect(mutations[0]?.keyHash).toMatch(/^[0-9a-f]{64}$/);
    await expect(
      prisma.cartItem.findFirstOrThrow({
        where: { cart: { customerId }, variantId: variantIds[0] },
        select: { quantity: true },
      }),
    ).resolves.toEqual({ quantity: 4 });
  });

  it('enforces the line quantity bound under concurrent increments', async () => {
    await seedCart([{ variantId: variantIds[0], quantity: 999_998 }]);

    const results = await Promise.allSettled([
      cart.addForUser(
        userId,
        { variantId: variantIds[0], quantity: 1 },
        `quantity-limit-a-${runId}`,
      ),
      cart.addForUser(
        userId,
        { variantId: variantIds[0], quantity: 1 },
        `quantity-limit-b-${runId}`,
      ),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    const rejection = results.find(
      ({ status }) => status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejection.reason).toBeInstanceOf(UnprocessableEntityException);
    const storedLine = await prisma.cartItem.findFirstOrThrow({
      where: { cart: { customerId }, variantId: variantIds[0] },
    });
    expect(storedLine.quantity).toBe(999_999);
  });

  it('enforces 100 distinct lines under concurrent inserts', async () => {
    await seedCart(
      variantIds.slice(0, 99).map((variantId) => ({
        variantId,
        quantity: 1,
      })),
    );

    const results = await Promise.allSettled([
      cart.addForUser(
        userId,
        { variantId: variantIds[99], quantity: 1 },
        `line-limit-a-${runId}`,
      ),
      cart.addForUser(
        userId,
        { variantId: variantIds[100], quantity: 1 },
        `line-limit-b-${runId}`,
      ),
    ]);

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    const rejection = results.find(
      ({ status }) => status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejection.reason).toBeInstanceOf(ConflictException);
    await expect(
      prisma.cartItem.count({ where: { cart: { customerId } } }),
    ).resolves.toBe(100);
  });

  it('does not increment the version for a no-op remove', async () => {
    await seedCart([{ variantId: variantIds[0], quantity: 1 }]);
    const before = await prisma.cart.findUniqueOrThrow({
      where: { customerId },
    });

    await cart.removeForUser(userId, variantIds[1], `remove-absent-${runId}`);

    const after = await prisma.cart.findUniqueOrThrow({
      where: { customerId },
    });
    expect(after.version).toBe(before.version);
  });

  it('does not increment the version for a no-op absolute set', async () => {
    await seedCart([{ variantId: variantIds[0], quantity: 3 }]);
    const before = await prisma.cart.findUniqueOrThrow({
      where: { customerId },
    });

    await cart.setForUser(userId, variantIds[0], 3, `set-no-op-${runId}`);

    const after = await prisma.cart.findUniqueOrThrow({
      where: { customerId },
    });
    expect(after.version).toBe(before.version);
  });

  async function seedCart(
    items: Array<{ variantId: string; quantity: number }>,
  ): Promise<void> {
    await prisma.cart.create({
      data: {
        customerId,
        items: { createMany: { data: items } },
      },
    });
  }

  async function resetCartState(): Promise<void> {
    await prisma.cartMutation.deleteMany({ where: { customerId } });
    await prisma.cart.deleteMany({ where: { customerId } });
  }
});

function numericSuffix(value: string): string {
  return value
    .replace(/[^0-9a-f]/gi, '')
    .split('')
    .map((character) => Number.parseInt(character, 16) % 10)
    .join('')
    .padEnd(9, '0')
    .slice(0, 9);
}
