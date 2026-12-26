import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CartService } from './cart.service';
import { promotionsService } from '../promotions/promotions.service';

const variant = {
  id: 'variant-drill-18v',
  sku: 'DRILL-18V-01',
  title: 'دریل شارژی ۱۸ ولت',
  salePrice: 12_500_000n,
  productId: 'product-drill', isActive: true, status: 'ACTIVE',
  product: { name: 'دریل شارژی', status: 'ACTIVE', categoryId: null, brandId: null },
  inventory: [{ available: 4 }],
};
const persistedCart = {
  id: 'cart-customer-1',
  customerId: 'customer-1',
  version: 2,
  updatedAt: new Date('2026-09-18T08:00:00.000Z'),
  items: [
    {
      cartId: 'cart-customer-1',
      variantId: variant.id,
      quantity: 2,
      variant,
    },
  ],
};
const future = new Date('2099-01-01T00:00:00.000Z');

function setup() {
  const tx = {
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-1' }) },
    $executeRaw: vi.fn(),
    order: { findFirst: vi.fn() },
    cartMutation: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    productVariant: { findFirst: vi.fn().mockResolvedValue(variant), findMany: vi.fn() },
    cart: {
      upsert: vi.fn().mockResolvedValue({ id: persistedCart.id }),
      update: vi.fn(),
      findUnique: vi.fn().mockResolvedValue({ id: persistedCart.id }),
      findUniqueOrThrow: vi.fn().mockResolvedValue(persistedCart),
    },
    cartItem: {
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      upsert: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    customer: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: 'customer-1', userId: 'user-1' }),
    },
    cart: { findUnique: vi.fn().mockResolvedValue(persistedCart) },
    category: { findMany: vi.fn().mockResolvedValue([]) },
    promotion: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  return { service: new CartService(prisma as never), prisma, tx };
}

function fingerprint(scope: string, payload: Record<string, unknown>): string {
  return createHash('sha256')
    .update(JSON.stringify({ scope, payload }))
    .digest('hex');
}

describe('CartService', () => {
  const bundlePreviewKey = 'a'.repeat(64);

  it('returns no public bundle offers without database work by default', async () => {
    const { service, prisma } = setup();
    vi.stubEnv('PUBLIC_BUNDLE_PROMOTION_IDS', '');
    try {
      expect(await service.listPublicBundlesForUser('user-1')).toEqual({ data: { items: [] } });
      expect(prisma.customer.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });


  it('rejects invalid bundle reference or missing preview before touching persistence', async () => {
    const { service, prisma } = setup();
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 0, bundlePreviewKey, 'attempt')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 2_147_483_648, bundlePreviewKey, 'attempt')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addPublicBundleForUser('user-1', 'bundle\u0000', 1, bundlePreviewKey, 'attempt')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 1, bundlePreviewKey, null as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 1, bundlePreviewKey, '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 1, 'invalid-preview', 'attempt')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.customer.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { ...variant, isActive: false, status: 'ACTIVE' },
    { ...variant, isActive: true, status: 'INACTIVE' },
    { ...variant, isActive: true, status: 'ACTIVE', product: { ...variant.product, status: 'ARCHIVED' } },
  ])('rejects an unavailable existing cart line before writes', async unavailable => {
    const { service, tx } = setup();
    Object.assign(tx, {
      promotion: { findFirst: vi.fn().mockResolvedValue({
        bundleComponents: [{ variantId: variant.id, quantity: 1 }, { variantId: 'other', quantity: 1 }],
      }) },
    });
    tx.cart.findUnique.mockResolvedValue({
      ...persistedCart,
      items: [{ ...persistedCart.items[0], variant: unavailable }],
    });
    vi.stubEnv('PUBLIC_BUNDLE_PROMOTION_IDS', 'bundle');
    try {
      await expect(service.previewPublicBundleForUser('user-1', 'bundle', 2))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, bundlePreviewKey, 'bundle-unavailable'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect(tx.cart.upsert).not.toHaveBeenCalled();
      expect(tx.cartItem.upsert).not.toHaveBeenCalled();
      expect(tx.cart.update).not.toHaveBeenCalled();
      expect(tx.cartMutation.create).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('previews without writes, refuses stale prices, stock, cart version and discount, then commits the exact reviewed set', async () => {
    const { service, tx } = setup();
    const other = { ...variant, id: 'other', inventory: [{ available: 10 }] };
    Object.assign(tx, {
      promotion: {
        findFirst: vi.fn().mockResolvedValue({
          bundleComponents: [{ variantId: variant.id, quantity: 1 }, { variantId: other.id, quantity: 1 }],
        }),
        findMany: vi.fn().mockResolvedValue([{ id: 'bundle', name: 'Bundle', version: 2 }]),
      },
    });
    tx.cart.findUnique.mockResolvedValue(null);
    tx.cart.upsert.mockResolvedValue({ id: persistedCart.id, items: [] });
    tx.productVariant.findMany.mockResolvedValue([variant, other]);
    tx.cart.findUniqueOrThrow.mockResolvedValue({ ...persistedCart, items: [
      { cartId: persistedCart.id, variantId: variant.id, quantity: 1, variant },
      { cartId: persistedCart.id, variantId: other.id, quantity: 1, variant: other },
    ] });
    vi.stubEnv('PUBLIC_BUNDLE_PROMOTION_IDS', 'bundle');
    const pricing = vi.spyOn(promotionsService, 'price').mockImplementation(async (_db, input) => {
      const subtotal = input.lines.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n);
      const applied = input.lines.length ? [{
        promotionId: 'bundle', couponId: null, name: 'Bundle', kind: 'FIXED_BUNDLE_PRICE' as const,
        itemDiscount: 100n, shippingDiscount: 0n, allocations: [{ variantId: variant.id, amount: 100n }],
      }] : [];
      const itemDiscount = applied.length ? 100n : 0n;
      return { subtotal, couponCode: null, couponError: null,
        result: { itemDiscount, totalDiscount: itemDiscount, shippingDiscount: 0n, applied } };
    });
    try {
      const listed = await service.listPublicBundlesForUser('user-1');
      expect(listed.data.items).toEqual([expect.objectContaining({
        promotionId: 'bundle', promotionVersion: 2, name: 'Bundle',
        components: expect.arrayContaining([{ variantId: variant.id, sku: variant.sku, title: variant.title, quantity: 1 }]),
      })]);
      pricing.mockResolvedValueOnce({ subtotal: variant.salePrice * 2n, couponCode: null, couponError: null,
        result: { itemDiscount: 0n, totalDiscount: 0n, shippingDiscount: 0n, applied: [] } });
      expect(await service.listPublicBundlesForUser('user-1')).toEqual({ data: { items: [] } });
      pricing.mockRejectedValueOnce(new Error('database unavailable'));
      await expect(service.listPublicBundlesForUser('user-1')).rejects.toThrow('database unavailable');
      const { data: review } = await service.previewPublicBundleForUser('user-1', 'bundle', 2);
      expect(review.previewKey).toMatch(/^[a-f0-9]{64}$/u);
      expect(review.promotion.itemDiscount.amount).toBe('100');
      expect(await service.previewPublicBundleForUser('user-1', 'bundle', 2)).toEqual({ data: review });
      expect(tx.$executeRaw).toHaveBeenCalledTimes(5);
      expect(tx.cart.upsert).not.toHaveBeenCalled();
      expect(tx.cartItem.upsert).not.toHaveBeenCalled();

      tx.productVariant.findMany.mockResolvedValueOnce([{ ...variant, salePrice: variant.salePrice + 1n }, other]);
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-price-stale'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      tx.productVariant.findMany.mockResolvedValueOnce([variant, { ...other, inventory: [{ available: 9 }] }]);
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-stock-stale'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      tx.cart.findUnique.mockResolvedValueOnce({ ...persistedCart, items: [] });
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-cart-stale'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      pricing.mockResolvedValueOnce({ subtotal: variant.salePrice * 2n, couponCode: null, couponError: null,
        result: { itemDiscount: 0n, shippingDiscount: 0n, totalDiscount: 0n, applied: [] } });
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-discount-stale'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect(tx.cart.upsert).not.toHaveBeenCalled();
      expect(tx.cartItem.upsert).not.toHaveBeenCalled();
      expect(tx.cartMutation.create).not.toHaveBeenCalled();

      tx.productVariant.findMany.mockResolvedValueOnce([variant]);
      await expect(service.previewPublicBundleForUser('user-1', 'bundle', 2))
        .rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
      tx.productVariant.findMany.mockResolvedValueOnce([variant, { ...other, inventory: [{ available: -1 }] }]);
      await expect(service.previewPublicBundleForUser('user-1', 'bundle', 2))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      tx.productVariant.findMany.mockResolvedValueOnce([variant, { ...other, inventory: [{ available: 0 }] }]);
      await expect(service.previewPublicBundleForUser('user-1', 'bundle', 2))
        .rejects.toMatchObject({ response: { code: 'INSUFFICIENT_STOCK' } });
      tx.productVariant.findMany.mockResolvedValueOnce([variant, { ...other, inventory: [{ available: 0 }] }]);
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-no-stock'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      tx.cart.findUnique.mockResolvedValueOnce({ ...persistedCart, items: Array.from({ length: 100 }, (_, index) => ({
        ...persistedCart.items[0], variantId: `extra-${index}`, quantity: 1,
      })) });
      await expect(service.previewPublicBundleForUser('user-1', 'bundle', 2))
        .rejects.toMatchObject({ response: { code: 'CART_LINE_LIMIT_EXCEEDED' } });
      expect(tx.cartMutation.create).not.toHaveBeenCalled();

      const result = await service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-add');
      expect(result.data.cart.promotion?.itemDiscount.amount).toBe('100');
      expect(tx.cartItem.upsert).toHaveBeenCalledTimes(2);
      expect(tx.cart.update).toHaveBeenCalledTimes(1);
      expect(tx.cartMutation.create).toHaveBeenCalledOnce();

      tx.cart.findUniqueOrThrow.mockResolvedValueOnce(persistedCart);
      await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, review.previewKey, 'bundle-mismatch'))
        .rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      expect(tx.cartMutation.create).toHaveBeenCalledOnce();
    } finally {
      pricing.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('replays the exact bundle mutation response without repeating writes', async () => {
    const { service, tx } = setup();
    const payload = { promotionId: 'bundle', expectedVersion: 2, previewKey: bundlePreviewKey };
    const response = { data: { cart: { id: persistedCart.id } } };
    const recorded = {
      fingerprint: fingerprint('cart.public-bundle:/api/v1/cart/public-bundle', payload),
      responseJson: response, expiresAt: future,
    };
    tx.cartMutation.findUnique.mockResolvedValue(recorded);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, bundlePreviewKey, 'bundle-replay')).resolves.toEqual(response);
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, 'b'.repeat(64), 'bundle-replay'))
      .rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    expect(tx.customer.findFirst).toHaveBeenCalledWith({
      where: { id: 'customer-1', userId: 'user-1', status: 'ACTIVE' }, select: { id: true },
    });
    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
    expect(tx.cartMutation.create).not.toHaveBeenCalled();
  });

  it('does not read a stored replay after bundle customer ownership or activity is lost', async () => {
    const { service, tx } = setup();
    tx.customer.findFirst.mockResolvedValueOnce(null);
    tx.cartMutation.findUnique.mockResolvedValueOnce({
      fingerprint: fingerprint('cart.public-bundle:/api/v1/cart/public-bundle', { promotionId: 'bundle', expectedVersion: 2, previewKey: bundlePreviewKey }),
      responseJson: { data: { cart: { id: persistedCart.id } } }, expiresAt: future,
    });
    await expect(service.addPublicBundleForUser('user-1', 'bundle', 2, bundlePreviewKey, 'bundle-replay'))
      .rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    expect(tx.customer.findFirst).toHaveBeenCalledWith({
      where: { id: 'customer-1', userId: 'user-1', status: 'ACTIVE' }, select: { id: true },
    });
    expect(tx.cartMutation.findMany).not.toHaveBeenCalled();
    expect(tx.cartMutation.findUnique).not.toHaveBeenCalled();
    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
    expect(tx.cartMutation.create).not.toHaveBeenCalled();
  });

  it('reads only owned regular orders and rejects a missing or unfinished source', async () => {
    const { service, tx } = setup();
    tx.order.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      status: 'PENDING_PAYMENT', items: [{ variantId: variant.id, quantity: 2 }],
    });
    await expect(service.reorderForUser('user-1', 'order-1', 'reorder-key'))
      .rejects.toMatchObject({ response: { code: 'ORDER_NOT_FOUND' } });
    await expect(service.reorderForUser('user-1', 'order-1', 'reorder-key'))
      .rejects.toMatchObject({ response: { code: 'ORDER_STATE_CONFLICT' } });
    expect(tx.order.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'order-1', customerId: 'customer-1', customDoorOrder: null },
    }));
    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
  });

  it('writes one combined line for historical quantities of the same live SKU', async () => {
    const { service, tx } = setup();
    tx.order.findFirst.mockResolvedValue({ status: 'PAID', items: [
      { variantId: variant.id, quantity: 1 }, { variantId: variant.id, quantity: 2 },
    ] });
    tx.productVariant.findMany.mockResolvedValue([variant]);
    tx.cart.upsert.mockResolvedValue({ id: persistedCart.id, items: [{ variantId: variant.id, quantity: 1 }] });
    await service.reorderForUser('user-1', 'order-1', 'reorder-key');
    expect(tx.cartItem.upsert).toHaveBeenCalledOnce();
    expect(tx.cartItem.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { quantity: 4 } }));
    tx.productVariant.findMany.mockResolvedValueOnce([]);
    await expect(service.reorderForUser('user-1', 'order-1', 'updated-key'))
      .rejects.toMatchObject({ response: { code: 'SKU_NOT_FOUND' } });
    expect(tx.cartItem.upsert).toHaveBeenCalledOnce();
  });

  it('returns a server-priced persisted cart without writing', async () => {
    const { service, prisma } = setup();

    const result = await service.getForUser('user-1');

    expect(result.data.cart.lines[0].unitPrice.amount).toBe('12500000');
    expect(result.data.cart.lines[0].lineTotal.amount).toBe('25000000');
    expect(result.data.cart.lines[0].available).toBe(4);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns an explicit empty view without creating a cart', async () => {
    const { service, prisma } = setup();
    prisma.cart.findUnique.mockResolvedValue(null);

    const result = await service.getForUser('user-1');

    expect(result.data.cart).toMatchObject({
      id: null,
      version: 0,
      lines: [],
      updatedAt: null,
      quote: {
        subtotal: { amount: '0', currency: 'IRR' },
        shipping: { amount: '0', currency: 'IRR' },
        total: { amount: '0', currency: 'IRR' },
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an unlinked authenticated user', async () => {
    const { service, prisma } = setup();
    prisma.customer.findUnique.mockResolvedValue(null);

    await expect(service.getForUser('user-2')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.cart.findUnique).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1_000_000, 1.5])(
    'rejects add quantity %s before persistence',
    async (quantity) => {
      const { service, prisma } = setup();

      await expect(
        service.addForUser(
          'user-1',
          { variantId: variant.id, quantity },
          'add-invalid',
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([' ', 'x'.repeat(129), 'unsafe\nkey'])(
    'rejects invalid idempotency key %j before persistence',
    async (key) => {
      const { service, prisma } = setup();

      await expect(
        service.addForUser(
          'user-1',
          { variantId: variant.id, quantity: 1 },
          key,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects an inactive or unknown variant', async () => {
    const { service, tx } = setup();
    tx.productVariant.findFirst.mockResolvedValue(null);

    await expect(
      service.addForUser(
        'user-1',
        { variantId: 'variant-missing', quantity: 1 },
        'add-missing',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('adds a line and persists only the hashed, scoped replay key', async () => {
    const { service, prisma, tx } = setup();

    const result = await service.addForUser(
      'user-1',
      { variantId: variant.id, quantity: 1 },
      'checkout-client-retry-1',
    );

    expect(result.data.cart.lines[0].quantity).toBe(2);
    expect(tx.cartMutation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: 'customer-1',
        scope: 'cart.add:/api/v1/cart/lines',
        idempotencyKey: null,
        keyHash: createHash('sha256')
          .update('checkout-client-retry-1')
          .digest('hex'),
        expiresAt: expect.any(Date),
      }),
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('replays a scoped response without repeating cart side effects', async () => {
    const { service, tx } = setup();
    const payload = { variantId: variant.id, quantity: 1 };
    const response = { data: { cart: { id: persistedCart.id } } };
    tx.cartMutation.findUnique.mockResolvedValueOnce({
      id: 'mutation-1',
      fingerprint: fingerprint('cart.add:/api/v1/cart/lines', payload),
      responseJson: response,
      expiresAt: future,
    });

    await expect(
      service.addForUser('user-1', payload, 'add-replay'),
    ).resolves.toEqual(response);
    expect(tx.productVariant.findFirst).not.toHaveBeenCalled();
    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
  });

  it('replays an unexpired legacy record during the migration window', async () => {
    const { service, tx } = setup();
    const payload = { variantId: variant.id, quantity: 1 };
    const response = { data: { cart: { id: persistedCart.id } } };
    tx.cartMutation.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'legacy-mutation-1',
        idempotencyKey: 'legacy-add-key',
        fingerprint: createHash('sha256')
          .update(JSON.stringify(payload))
          .digest('hex'),
        responseJson: response,
        expiresAt: future,
      });

    await expect(
      service.addForUser('user-1', payload, 'legacy-add-key'),
    ).resolves.toEqual(response);
    expect(tx.productVariant.findFirst).not.toHaveBeenCalled();
  });

  it('allows the same opaque key in a different operation scope', async () => {
    const { service, tx } = setup();

    await service.addForUser(
      'user-1',
      { variantId: variant.id, quantity: 1 },
      'shared-client-key',
    );
    await service.setForUser('user-1', variant.id, 3, 'shared-client-key');

    expect(tx.cartMutation.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          scope: 'cart.add:/api/v1/cart/lines',
        }),
      }),
    );
    expect(tx.cartMutation.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          scope: 'cart.set:/api/v1/cart/lines/:variantId',
        }),
      }),
    );
  });

  it('rejects a scoped key reused with a different payload', async () => {
    const { service, tx } = setup();
    tx.cartMutation.findUnique.mockResolvedValueOnce({
      id: 'mutation-conflict',
      fingerprint: 'different',
      responseJson: {},
      expiresAt: future,
    });

    await expect(
      service.addForUser(
        'user-1',
        { variantId: variant.id, quantity: 1 },
        'add-conflict',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deletes an expired exact replay before accepting the key again', async () => {
    const { service, tx } = setup();
    tx.cartMutation.findUnique
      .mockResolvedValueOnce({
        id: 'mutation-expired',
        expiresAt: new Date('2020-01-01T00:00:00.000Z'),
      })
      .mockResolvedValueOnce(null);

    await service.addForUser(
      'user-1',
      { variantId: variant.id, quantity: 1 },
      'expired-replay',
    );

    expect(tx.cartMutation.delete).toHaveBeenCalledWith({
      where: { id: 'mutation-expired' },
    });
    expect(tx.cartMutation.create).toHaveBeenCalledOnce();
  });

  it('bounds opportunistic expired replay cleanup', async () => {
    const { service, tx } = setup();
    tx.cartMutation.findMany.mockResolvedValue([
      { id: 'expired-1' },
      { id: 'expired-2' },
    ]);

    await service.setForUser('user-1', variant.id, 3, 'cleanup-expired');

    expect(tx.cartMutation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
    expect(tx.cartMutation.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['expired-1', 'expired-2'] } },
    });
  });

  it('rejects a new line after the 100-line limit', async () => {
    const { service, tx } = setup();
    tx.cartItem.count.mockResolvedValue(100);

    await expect(
      service.addForUser(
        'user-1',
        { variantId: variant.id, quantity: 1 },
        'line-limit',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('increments an existing line without applying the distinct-line limit', async () => {
    const { service, tx } = setup();
    tx.cartItem.findUnique.mockResolvedValue({ quantity: 2 });
    tx.cartItem.count.mockResolvedValue(100);

    await service.addForUser(
      'user-1',
      { variantId: variant.id, quantity: 1 },
      'increment-existing',
    );

    expect(tx.cartItem.count).not.toHaveBeenCalled();
    expect(tx.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { quantity: 3 } }),
    );
  });

  it('rejects an increment that would exceed the line quantity bound', async () => {
    const { service, tx } = setup();
    tx.cartItem.findUnique.mockResolvedValue({ quantity: 999_999 });

    await expect(
      service.addForUser(
        'user-1',
        { variantId: variant.id, quantity: 1 },
        'quantity-limit',
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
  });

  it('removes a line and increments the cart version once', async () => {
    const { service, tx } = setup();

    await service.removeForUser('user-1', variant.id, 'remove-existing');

    expect(tx.cartItem.deleteMany).toHaveBeenCalledWith({
      where: { cartId: persistedCart.id, variantId: variant.id },
    });
    expect(tx.cart.update).toHaveBeenCalledOnce();
  });

  it('does not drift the version when removing an absent line', async () => {
    const { service, tx } = setup();
    tx.cartItem.deleteMany.mockResolvedValue({ count: 0 });

    await service.removeForUser('user-1', variant.id, 'remove-absent-line');

    expect(tx.cart.update).not.toHaveBeenCalled();
  });

  it('records an idempotent empty remove without creating a cart', async () => {
    const { service, tx } = setup();
    tx.cart.findUnique.mockResolvedValue(null);

    const response = await service.removeForUser(
      'user-1',
      variant.id,
      'remove-no-cart',
    );

    expect(response.data.cart).toMatchObject({ id: null, version: 0 });
    expect(tx.cart.upsert).not.toHaveBeenCalled();
    expect(tx.cartMutation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cartId: null }),
    });
  });

  it('sets an absolute quantity and records a scoped replay', async () => {
    const { service, tx } = setup();

    await service.setForUser('user-1', variant.id, 3, 'set-absolute');

    expect(tx.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          cartId: persistedCart.id,
          variantId: variant.id,
          quantity: 3,
        },
        update: { quantity: 3 },
      }),
    );
    expect(tx.cartMutation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: 'cart.set:/api/v1/cart/lines/:variantId',
      }),
    });
  });

  it('does not drift the version when setting the existing quantity', async () => {
    const { service, tx } = setup();
    tx.cartItem.findUnique.mockResolvedValue({ quantity: 3 });

    await service.setForUser('user-1', variant.id, 3, 'set-no-op');

    expect(tx.cartItem.upsert).not.toHaveBeenCalled();
    expect(tx.cart.update).not.toHaveBeenCalled();
    expect(tx.cartMutation.create).toHaveBeenCalledOnce();
  });

  it.each([100, 250, 1000, 25_000, 999_999])(
    'accepts a directly entered bulk quantity of %s in one mutation',
    async (quantity) => {
      const { service, tx } = setup();

      await service.setForUser('user-1', variant.id, quantity, 'set-bulk');

      expect(tx.cartItem.upsert).toHaveBeenCalledOnce();
      expect(tx.cartItem.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ update: { quantity } }),
      );
    },
  );

  it.each([0, -1, 1_000_000, 1.5, Number.MAX_SAFE_INTEGER, Number.NaN])(
    'rejects set quantity %s before persistence',
    async (quantity) => {
      const { service, prisma } = setup();

      await expect(
        service.setForUser('user-1', variant.id, quantity, 'set-invalid'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('retries a serializable conflict with the same operation', async () => {
    const { service, prisma, tx } = setup();
    prisma.$transaction
      .mockRejectedValueOnce({ code: 'P2034' })
      .mockImplementationOnce(
        async (callback: (transaction: typeof tx) => unknown) => callback(tx),
      );

    await service.setForUser('user-1', variant.id, 3, 'retry-serialization');

    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('returns a stable conflict after exhausting serialization retries', async () => {
    const { service, prisma } = setup();
    prisma.$transaction.mockRejectedValue({ code: 'P2034' });

    await expect(
      service.setForUser('user-1', variant.id, 3, 'retry-exhausted'),
    ).rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(5);
  });
});
