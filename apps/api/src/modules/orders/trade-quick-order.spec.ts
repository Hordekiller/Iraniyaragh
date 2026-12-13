import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { normalizeTradeQuickOrder, priceTradeQuickOrder, requireTradeCustomer } from './trade-quick-order';

const row = { variantId: 'id1', sku: 'SKU-1', skuKey: 'SKU-1', productId: 'product', salePrice: 1000n,
  inventory: [{ available: 6 }], product: { categoryId: null, brandId: null, status: 'ACTIVE' }, status: 'ACTIVE', isActive: true };
const sku = { sku: 'SKU-1', quantity: 2 };

function harness() {
  const data = {
    customerTradeAccount: { findFirst: vi.fn().mockResolvedValue({ customerId: 'customer' }) },
    productVariant: { findMany: vi.fn().mockResolvedValue([{ ...row, id: row.variantId }]) },
    cart: { findUnique: vi.fn().mockResolvedValue(null) },
    category: { findMany: vi.fn().mockResolvedValue([]) },
    promotion: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { db: data as unknown as Prisma.TransactionClient, data };
}

describe('trade quick order preview', () => {
  it('normalizes case and rejects duplicate or out of bounds input', () => {
    expect(normalizeTradeQuickOrder({ lines: [{ sku: 'sku-2', quantity: 1 }, { ...sku, sku: ' sku-1 ' }] }))
      .toEqual([sku, { sku: 'SKU-2', quantity: 1 }]);
    expect(() => normalizeTradeQuickOrder({ lines: [sku, { ...sku, sku: 'sku-1' }] })).toThrow();
    expect(() => normalizeTradeQuickOrder({ lines: [{ ...sku, quantity: 0 }] })).toThrow();
    expect(() => normalizeTradeQuickOrder({ lines: [] })).toThrow();
  });

  it('checks trade approval and computes a deterministic fingerprint that binds the owned cart version and prices', async () => {
    const { db, data } = harness();
    await requireTradeCustomer(db, 'customer');
    expect(data.customerTradeAccount.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { customerId: 'customer', status: 'APPROVED', customer: { status: 'ACTIVE' } },
    }));
    const first = await priceTradeQuickOrder(db, 'customer', [sku], new Date(0));
    const second = await priceTradeQuickOrder(db, 'customer', [sku], new Date(100));
    expect(first).toEqual(second);
    expect(first).toMatchObject({ items: [{ variantId: 'id1', quantity: 2 }], preview: {
      cartPayable: { amount: '2000' }, lines: [{ available: 6, projectedLineTotal: { amount: '2000' } }],
    } });
    data.cart.findUnique.mockResolvedValue({ version: 1, couponIntent: null, items: [{ quantity: 1, variantId: row.variantId, variant: row }] });
    const changed = await priceTradeQuickOrder(db, 'customer', [sku], new Date(100));
    expect(changed.preview.previewKey).not.toBe(first.preview.previewKey);
    expect(changed.preview.lines).toMatchObject([{ available: 5, projectedLineTotal: { amount: '3000' } }]);
    data.customerTradeAccount.findFirst.mockResolvedValue(null);
    await expect(requireTradeCustomer(db, 'customer')).rejects.toMatchObject({ response: { code: 'FORBIDDEN' } });
  });

  it('returns individual unavailable statuses and no key or applied lines', async () => {
    const { db } = harness();
    const result = await priceTradeQuickOrder(db, 'customer', [{ ...sku, quantity: 7 }, { sku: 'UNKNOWN', quantity: 1 }], new Date(0));
    expect(result).toMatchObject({ items: [], preview: {
      previewKey: null, cartPayable: null, lines: [{ status: 'INSUFFICIENT_STOCK' }, { status: 'SKU_UNAVAILABLE' }],
    } });
  });
});
