import type { PromotionInput, PromotionSimulationInput } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { PromotionAdminService } from './promotion-admin.service';
import { simulatePromotion } from './promotion-simulation';

const draft: PromotionInput = {
  name: 'پیش‌نویس', description: null, badgeText: null, mode: 'AUTOMATIC', kind: 'FIXED_ITEM',
  percentBp: null, amount: '500', maxDiscount: null, minOrder: null, maxOrder: null,
  startsAt: null, endsAt: null, maxRedemptions: null, perCustomerLimit: null, firstPurchaseOnly: false,
  customerId: null, stackable: false, priority: 0, targets: [],
};
const currentRule = {
  ...draft, id: 'active-rule', name: 'قیمت پله‌ای', amount: null, kind: 'TIERED_UNIT_PRICE', isActive: true,
  usedCount: 0, quantityTiers: [{ minimumQuantity: 2, unitPrice: '3000' }], bundleComponents: [],
  tradeOnly: false, shippingMinimumQuantity: null, shippingMethodCode: null, shippingGeography: null,
};
const orderLine = { id: 'sku-line', sku: 'SKU-A', skuKey: 'SKU-A', salePrice: 4000n, productId: 'p', product: { categoryId: null, brandId: null }, inventory: [{ available: 1 }, { available: 1 }] };
const input: PromotionSimulationInput = { lines: [{ sku: 'sku-a', quantity: 2 }], customer: { trade: false, firstPurchase: true } };
const destination = { version: 1, provinceId: 'pr', cityId: 'ct' };

function harness() {
  const data = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-id' }), findUnique: vi.fn() },
    shippingMethod: { findUnique: vi.fn().mockResolvedValue({ isActive: true, amount: 3000n }) },
    deliveryGeographyRevision: { findFirst: vi.fn().mockResolvedValue({ version: 1, provinces: [{ id: 'pr', cities: [{ id: 'ct' }] }], sourceUrl: 'https://reference.example.test/1' }) },
    productVariant: { findMany: vi.fn().mockResolvedValue([orderLine]), count: vi.fn().mockResolvedValue(0) },
    product: { count: vi.fn().mockResolvedValue(0) }, brand: { count: vi.fn().mockResolvedValue(0) },
    category: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
    promotion: { findMany: vi.fn().mockResolvedValue([currentRule]), findUnique: vi.fn().mockResolvedValue({ usedCount: 1 }) },
    coupon: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const tx = data as unknown as Prisma.TransactionClient;
  const prisma = {
    $transaction: vi.fn(async (fn: (db: Prisma.TransactionClient) => Promise<unknown>) => fn(tx)),
  } as unknown as PrismaService;
  const audit = { record: vi.fn() };
  const admin = new PromotionAdminService(prisma, audit as unknown as AuditLogService);
  return { tx, data, admin, audit, validate: vi.fn().mockResolvedValue(undefined) };
}

describe('commercial promotion simulation', () => {
  it('runs real pricing in the read-only transaction and reports rejected combinations', async () => {
    const { data, admin, audit } = harness();
    const result = await admin.simulate({ ...input, draft: { promotion: draft }, destination, shippingMethodCode: 'post' });
    expect(result).toMatchObject({
      subtotal: { amount: '8000' }, shipping: { amount: '3000' }, itemDiscount: { amount: '2000' },
      shippingDiscount: { amount: '0' }, payable: { amount: '9000' },
      lines: [{ sku: 'SKU-A', quantity: 2, available: 2, discount: { amount: '2000' } }],
      rejected: [{ promotionId: 'unsaved-promotion', reason: 'COMBINATION' }],
      applied: [{ promotionId: 'active-rule' }],
    });
    expect(data.$executeRaw).toHaveBeenCalledOnce();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('evaluates a saved edit in place and loads existing coupon rules and real customers', async () => {
    const { tx, data, validate } = harness();
    const replacing = { ...draft, amount: '2000' };
    const result = await simulatePromotion(tx, {
      ...input, draft: { id: 'active-rule', promotion: replacing }, customer: { id: 'customer-id' }, couponCode: 'NOTFOUND',
    }, validate);
    expect(data.promotion.findUnique).toHaveBeenCalledWith({ where: { id: 'active-rule' }, select: { usedCount: true } });
    expect(validate).toHaveBeenCalledWith(expect.objectContaining({ amount: 2000n }));
    expect(result.applied).toMatchObject([{ promotionId: 'active-rule', name: 'پیش‌نویس', discount: { amount: '4000' } }]);
    expect(result.couponError?.code).toBe('COUPON_NOT_FOUND');
  });

  it('explains inactive draft dates and deterministic amount and quantity gates', async () => {
    const { tx, data, validate } = harness();
    data.promotion.findMany.mockResolvedValue([{ ...currentRule, minOrder: 9000n }]);
    const result = await simulatePromotion(tx, {
      ...input, draft: { promotion: { ...draft, startsAt: '2099-01-01T00:00:00Z' } },
    }, validate);
    expect(result.rejected).toEqual(expect.arrayContaining([
      expect.objectContaining({ promotionId: 'active-rule', reason: 'MIN_ORDER' }),
      expect.objectContaining({ promotionId: 'unsaved-promotion', reason: 'NOT_STARTED' }),
    ]));
    const couponDraft = await simulatePromotion(tx, { ...input, draft: { promotion: { ...draft, mode: 'COUPON' } } }, validate);
    expect(couponDraft.rejected).toContainEqual(expect.objectContaining({ reason: 'COUPON_REQUIRED' }));
  });

  it('rejects invalid SKU quantities, duplicate SKUs, stale geography and unconfigured shipping', async () => {
    const { tx, data, validate } = harness();
    await expect(simulatePromotion(tx, { ...input, lines: [{ sku: 'sku-a', quantity: 0 }] }, validate)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    await expect(simulatePromotion(tx, { ...input, lines: [...input.lines, { sku: 'SKU-A', quantity: 1 }] }, validate)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    await expect(simulatePromotion(tx, { ...input, destination: { ...destination, version: 2 } }, validate)).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
    await expect(simulatePromotion(tx, { ...input, destination: { ...destination, cityId: 'unknown' } }, validate)).rejects.toMatchObject({ response: { code: 'INVALID_REQUEST' } });
    data.shippingMethod.findUnique.mockResolvedValue(null);
    await expect(simulatePromotion(tx, { ...input, shippingMethodCode: 'unknown' }, validate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
  });
});
