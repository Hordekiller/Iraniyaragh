import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';

const variant = {
  id: 'variant-1', productId: 'product-1', sku: 'SKU-1', barcode: '123', title: 'Variant', costPrice: 100n, salePrice: 200n,
  weightGrams: 10, lengthCm: null, widthCm: null, heightCm: null, status: 'ACTIVE', isActive: true, version: 3,
  createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    attributeDefinition: {
      create: vi.fn().mockResolvedValue({ id: 'attribute-1', code: 'color', name: 'Color', description: null, status: 'ACTIVE', version: 1, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'), options: [], _count: { options: 0 } }),
      findUnique: vi.fn().mockResolvedValue({ id: 'attribute-1', code: 'color', name: 'Color', description: null, status: 'ACTIVE', version: 1, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'), options: [], _count: { options: 0 } }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'attribute-1', code: 'color', name: 'Colour', description: null, status: 'ACTIVE', version: 2, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'), options: [], _count: { options: 0 } }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    attributeOption: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn(),
    },
    productVariant: {
      findUnique: vi.fn().mockResolvedValue(variant),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ ...variant, version: 4 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    variantPriceRecord: {
      create: vi.fn().mockResolvedValue({ id: 'price-1', variantId: variant.id, costPrice: 110n, salePrice: 220n, effectiveAt: new Date('2026-01-02T00:00:00Z'), source: 'ADMIN', actorUserId: 'actor-1', reason: 'Increase', requestId: 'req-1', createdAt: new Date('2026-01-02T00:00:00Z') }),
    },
  };
  const prisma = {
    attributeDefinition: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  };
  const audit = { record: vi.fn() };
  const idempotency = { run: vi.fn(async ({ execute }: { execute: (client: typeof tx) => unknown }) => { const result = await execute(tx) as { response?: unknown }; return result.response ?? result; }) };
  return { service: new CatalogService(prisma as never, audit as never, idempotency as never), prisma, tx, audit };
}

describe('CatalogService P2 variant mutations', () => {
  it('rejects SKU changes before touching persistence', async () => {
    const { service } = setup();
    await expect(service.updateVariant('actor-1', 'variant-1', { sku: 'NEW', expectedVersion: 3 })).rejects.toMatchObject({ response: { code: 'SKU_CHANGE_NOT_ALLOWED' } });
  });

  it('normalizes blank barcodes to null and performs a versioned update', async () => {
    const { service, tx } = setup();
    const result = await service.updateVariant('actor-1', 'variant-1', { barcode: '   ', expectedVersion: 3 });
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'variant-1', version: 3 }, data: expect.objectContaining({ barcode: null }) }));
    expect(result.data.variant.version).toBe(4);
  });

  it('returns the persisted inventory unit from a staff mutation response', async () => {
    const { service, tx } = setup();
    tx.productVariant.findUniqueOrThrow.mockResolvedValue({ ...variant, version: 4, inventoryUnit: 'MM' });
    const result = await service.updateVariant('actor-1', 'variant-1', { title: 'Reviewed', expectedVersion: 3 });
    expect(result.data.variant.inventoryUnit).toBe('MM');
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { title: 'Reviewed', version: { increment: 1 } } }));
  });

  it('rejects a stale variant update without writing', async () => {
    const { service, tx } = setup();
    tx.productVariant.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateVariant('actor-1', 'variant-1', { title: 'New', expectedVersion: 2 })).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
  });

  it('updates status and legacy isActive together', async () => {
    const { service, tx } = setup();
    await service.updateVariantStatus('actor-1', 'status-key', 'variant-1', { status: 'INACTIVE', expectedVersion: 3 });
    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({ where: { id: 'variant-1', version: 3 }, data: { status: 'INACTIVE', isActive: false, version: { increment: 1 } } });
  });

  it('records an accepted price mutation in the same transaction', async () => {
    const { service, tx, audit } = setup();
    const result = await service.updateVariantPrice('actor-1', 'variant-1', { costPrice: { amount: '110', currency: 'IRR' }, salePrice: { amount: '220', currency: 'IRR' }, reason: 'Increase', expectedVersion: 3 });
    expect(tx.variantPriceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ variantId: 'variant-1', source: 'ADMIN', actorUserId: 'actor-1', reason: 'Increase' }) }));
    expect(result.data.record.costPrice?.amount).toBe('110');
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('records an explicitly unknown cost as null without changing the sale price', async () => {
    const { service, tx } = setup();
    tx.productVariant.findUniqueOrThrow.mockResolvedValue({ ...variant, costPrice: null, salePrice: 220n, version: 4 });
    tx.variantPriceRecord.create.mockResolvedValue({ id: 'price-unknown', variantId: variant.id, costPrice: null, salePrice: 220n, effectiveAt: new Date('2026-01-02T00:00:00Z'), source: 'ADMIN', actorUserId: 'actor-1', reason: null, requestId: 'req-1', createdAt: new Date('2026-01-02T00:00:00Z') });

    const result = await service.updateVariantPrice('actor-1', 'variant-1', { costPrice: null, salePrice: { amount: '220', currency: 'IRR' }, expectedVersion: 3 });

    expect(tx.productVariant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ costPrice: null, salePrice: 220n }) }));
    expect(tx.variantPriceRecord.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ costPrice: null, salePrice: 220n }) }));
    expect(result.data.record.costPrice).toBeNull();
  });

  it('maps a stale price mutation to STALE_VERSION', async () => {
    const { service, tx } = setup();
    tx.productVariant.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateVariantPrice('actor-1', 'variant-1', { costPrice: { amount: '110', currency: 'IRR' }, salePrice: { amount: '220', currency: 'IRR' }, expectedVersion: 2 })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.variantPriceRecord.create).not.toHaveBeenCalled();
  });

  it('creates an attribute with normalized options inside the idempotent transaction', async () => {
    const { service, tx, audit } = setup();
    const result = await service.createAttribute('actor-1', 'attribute-key', { code: ' color ', name: ' Colour ', options: [{ code: ' red ', label: ' Red ' }] });
    expect(tx.attributeDefinition.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ code: 'color', name: 'Colour', options: { create: [{ code: 'red', label: 'Red', status: 'ACTIVE' }] } }) }));
    expect(result.data.attribute.code).toBe('color');
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('rejects stale attribute edits before returning the updated projection', async () => {
    const { service, tx } = setup();
    tx.attributeDefinition.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.updateAttribute('actor-1', 'attribute-1', { name: 'New', expectedVersion: 0 })).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
  });

  it('returns an attribute detail with its options', async () => {
    const { service, prisma } = setup();
    prisma.attributeDefinition.findUnique.mockResolvedValue({
      id: 'attribute-1', code: 'color', name: 'Color', description: null, status: 'ACTIVE', version: 1,
      createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z'),
      options: [{ id: 'option-1', code: 'red', label: 'Red', status: 'ACTIVE', version: 1, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') }],
      _count: { options: 1 },
    });
    const result = await service.getAttribute('attribute-1');
    expect(prisma.attributeDefinition.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'attribute-1' } }));
    expect(result.data.attribute.options).toHaveLength(1);
    expect(result.data.attribute.options[0].label).toBe('Red');
  });

  it('throws NotFound when an attribute id does not exist', async () => {
    const { service, prisma } = setup();
    prisma.attributeDefinition.findUnique.mockResolvedValue(null);
    await expect(service.getAttribute('missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});
