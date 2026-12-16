import type { CommerceEstimateInput } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { RateLimitService } from '../auth/rate-limit.service';
import { CommerceEstimateController } from './commerce-estimate.controller';
import { CommerceEstimateService } from './commerce-estimate.service';

const city = { id: 'karaj', name: 'کرج' };
const province = { id: 'alborz', code: 'ALB', name: 'البرز', cities: [city, { id: 'other', name: 'شهر دیگر' }] };
const destination = { version: 1, provinceId: province.id, cityId: city.id };
const shippingRule = {
  id: 'shipping', name: 'ارسال رایگان کرج', kind: 'FREE_SHIPPING', mode: 'AUTOMATIC', percentBp: null, amount: null,
  maxDiscount: null, minOrder: 20000n, maxOrder: null, shippingMinimumQuantity: 2, shippingMethodCode: 'post',
  shippingGeography: { version: 1, includeProvinceIds: [], includeCityIds: ['karaj'], excludeProvinceIds: [], excludeCityIds: [] },
  stackable: true, priority: 10, quantityTiers: [], bundleComponents: [], targets: [], maxRedemptions: null,
  perCustomerLimit: null, firstPurchaseOnly: false, customerId: null, tradeOnly: false,
};
const tradeRule = {
  ...shippingRule, id: 'trade', name: 'همکار', kind: 'TIERED_UNIT_PRICE', minOrder: null, shippingMinimumQuantity: null,
  shippingMethodCode: null, shippingGeography: null, quantityTiers: [{ minimumQuantity: 2, unitPrice: '8000' },
    { minimumQuantity: 5, unitPrice: '7000' }], tradeOnly: true,
};
const variant = {
  id: 'variant-a', productId: 'product-a', salePrice: 10000n,
  product: { categoryId: 'category-a', brandId: null, status: 'ACTIVE' },
  status: 'ACTIVE', isActive: true, inventory: [{ available: 3 }],
};
const estimate = (quantity = 1, target = destination): CommerceEstimateInput => ({
  basket: { lines: [{ variantId: variant.id, quantity }] }, destination: target,
});

function harness() {
  const db = {
    $executeRaw: vi.fn().mockResolvedValue(0), customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-a' }) },
    productVariant: { findMany: vi.fn().mockResolvedValue([variant]) },
    cart: { findUnique: vi.fn().mockResolvedValue({ couponIntent: null, items: [{ variant, variantId: variant.id, quantity: 2 }] }) },
    shippingMethod: { findMany: vi.fn().mockResolvedValue([{ code: 'post', title: 'پست', amount: 5000n }]) },
    category: { findMany: vi.fn().mockResolvedValue([{ id: 'category-a', parentId: null }]) },
    deliveryGeographyRevision: { findFirst: vi.fn().mockResolvedValue({ version: 1, sourceUrl: 'https://example.test/ref', provinces: [province] }) },
    promotion: { findMany: vi.fn().mockResolvedValue([shippingRule, tradeRule]) },
    customerTradeAccount: { findFirst: vi.fn().mockResolvedValue({ customerId: 'customer-a' }) },
  };
  const tx = vi.fn(async (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(db as unknown as Prisma.TransactionClient));
  const service = new CommerceEstimateService({ $transaction: tx } as unknown as PrismaService);
  return { db, service };
}

describe('commerce estimates', () => {
  it('prompts for an explicit destination and shows real progress and quoted methods', async () => {
    const { db, service } = harness();
    await expect(service.estimate({ basket: estimate().basket }, null)).resolves.toMatchObject({ shipping: { state: 'CHOOSE_DESTINATION' } });
    const near = await service.estimate(estimate(), null);
    expect(near.shipping).toEqual({ state: 'PROGRESS', methodTitle: 'پست', remainingAmount: { amount: '10000', currency: 'IRR' },
      remainingQuantity: 1, progress: 50 });
    expect((await service.estimate(estimate(2), null)).shipping).toEqual({ state: 'FREE', methodTitle: 'پست' });
    expect((await service.estimate(estimate(2, { ...destination, cityId: 'other' }), null)).shipping).toEqual({ state: 'UNAVAILABLE' });
    expect((await service.estimate(estimate(4), null)).shipping).toBeNull();
    expect(db.$executeRaw).toHaveBeenCalled();
  });

  it('uses the latest trade status, excludes thresholds beyond stock and reads the owned cart', async () => {
    const { db, service } = harness();
    const guest = await service.estimate(estimate(), null);
    expect(guest.lines[0]).toMatchObject({ current: null, tiers: [] });
    expect(db.customerTradeAccount.findFirst).not.toHaveBeenCalled();
    const approved = await service.estimate(estimate(), 'user-a');
    expect(approved.lines[0]?.tiers).toEqual([
      { quantity: 2, unitPrice: { amount: '8000', currency: 'IRR' }, lineTotal: { amount: '16000', currency: 'IRR' },
        tradeSaving: { amount: '4000', currency: 'IRR' }, tierSaving: { amount: '4000', currency: 'IRR' }, trade: true },
    ]);
    const atThreshold = await service.estimate(estimate(2), 'user-a');
    expect(atThreshold.lines[0]).toMatchObject({
      quantity: 2, current: { quantity: 2, tierSaving: { amount: '4000' } },
      tiers: [{ quantity: 2, tierSaving: { amount: '4000' } }],
    });
    const cart = await service.estimate({ basket: { cart: true }, destination }, 'user-a');
    expect(db.cart.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { customerId: 'customer-a' } }));
    expect(cart.promotion).toMatchObject({ payable: { amount: '16000' }, applied: [{ tradeOnly: true }] });
    db.customerTradeAccount.findFirst.mockResolvedValue(null);
    const revoked = await service.estimate({ basket: { cart: true }, destination }, 'user-a');
    expect(revoked.promotion).toMatchObject({ payable: { amount: '20000' }, applied: [] });
    expect(revoked.lines[0]).toMatchObject({ current: null, tiers: [] });
    db.cart.findUnique.mockResolvedValue(null);
    await expect(service.estimate({ basket: { cart: true } }, 'user-a')).resolves.toMatchObject({ lines: [], shipping: null });
  });

  it('rejects stale or unknown destinations and invalid baskets', async () => {
    const { db, service } = harness();
    await expect(service.estimate(estimate(1, { ...destination, version: 2 }), null)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    await expect(service.estimate(estimate(1, { ...destination, provinceId: 'wrong' }), null)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    await expect(service.estimate({ basket: { cart: true } }, null)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    await expect(service.estimate(estimate(0), null)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    db.customer.findFirst.mockResolvedValue(null);
    await expect(service.estimate(estimate(), 'removed')).rejects.toMatchObject({ response: { code: 'CUSTOMER_ACCOUNT_REQUIRED' } });
  });

  it('rate limits public and customer endpoints before estimating', async () => {
    const { service } = harness();
    const rate = { enforce: vi.fn().mockResolvedValue(undefined) };
    const controller = new CommerceEstimateController(service, rate as unknown as RateLimitService);
    await controller.publicEstimate({ ip: '127.0.0.1' } as Request, estimate());
    await controller.customerEstimate({ userId: 'customer-user' } as AuthPrincipalContext, estimate());
    expect(rate.enforce.mock.calls).toEqual([
      [{ dimension: 'commerce-estimate:ip', value: '127.0.0.1', context: 'ip' }],
      [{ dimension: 'commerce-estimate:customer', value: 'customer-user', context: 'identifier' }],
    ]);
  });
});
