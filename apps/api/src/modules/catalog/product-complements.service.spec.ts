import { describe, expect, it, vi } from 'vitest';
import { ProductComplementsService } from './product-complements.service';

const a = { id: 'target-a', slug: 'hinge', name: 'لولا' };
const b = { id: 'target-b', slug: 'handle', name: 'دستگیره' };
function setup() {
  const product = { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([b, a]) };
  const db = { product, productComplementConfig: { createMany: vi.fn().mockResolvedValue({ count: 1 }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    productComplement: { createMany: vi.fn(), deleteMany: vi.fn() } };
  const records = { run: async (request: { execute: (tx: typeof db) => Promise<{ response: unknown }> }) => (await request.execute(db)).response };
  const audit = { record: vi.fn() };
  const service = new ProductComplementsService(db as never, records as never, audit as never);
  const replace = (productIds: string[], expectedVersion = 0) => service.replace('source', 'staff', 'fixture-command', { expectedVersion, productIds });
  return { db, audit, product, service, replace };
}
const source = (items: { target: typeof a }[], version = 1) => ({ status: 'ACTIVE', complementConfig: { version, items } });

describe('catalog complements', () => {
  it('reads the ordered public projection and handles products without configuration', async () => {
    const { product, service } = setup();
    await expect(service.readPublic('missing')).rejects.toMatchObject({ status: 404 });
    await expect(service.readAdmin('missing')).rejects.toMatchObject({ status: 404 });
    product.findFirst.mockResolvedValueOnce({ complementConfig: null }).mockResolvedValueOnce(source([{ target: a }, { target: b }]));
    product.findUnique.mockResolvedValueOnce({ complementConfig: null }).mockResolvedValueOnce(source([{ target: a }]));
    await expect(service.readPublic('old-key')).resolves.toEqual([]);
    await expect(service.readPublic('sku-key')).resolves.toEqual([a, b]);
    await expect(service.readAdmin('product')).resolves.toEqual({ version: 0, items: [] });
    await expect(service.readAdmin('product')).resolves.toEqual({ version: 1, items: [a] });
    expect(product.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({
      status: 'ACTIVE', urlKeys: { some: { key: 'sku-key' } },
    }) }));
  });

  it('validates distinct current references before mutating ordered configuration', async () => {
    const { db, product, replace } = setup();
    for (const ids of [['source'], [a.id, a.id], Array.from({ length: 7 }, (_, index) => String(index))]) {
      await expect(replace(ids)).rejects.toMatchObject({ status: 400 });
    }
    await expect(replace([a.id])).rejects.toMatchObject({ status: 404 });
    product.findUnique.mockResolvedValueOnce({ status: 'ARCHIVED' }).mockResolvedValueOnce(source([], 2)).mockResolvedValue({ status: 'ACTIVE', complementConfig: null });
    await expect(replace([a.id])).rejects.toMatchObject({ status: 409 });
    await expect(replace([a.id])).rejects.toMatchObject({ status: 409 });
    product.findMany.mockResolvedValueOnce([]);
    await expect(replace([a.id])).rejects.toMatchObject({ status: 400 });
    expect(db.productComplement.createMany).not.toHaveBeenCalled();
    await expect(replace([a.id, b.id])).resolves.toEqual({ version: 1, items: [a, b] });
    expect(db.productComplement.createMany).toHaveBeenCalledWith({ data: [
      { sourceId: 'source', targetId: a.id, position: 0 }, { sourceId: 'source', targetId: b.id, position: 1 },
    ] });
  });

  it('preserves a no-op, fails stale updates and can explicitly clear a prior list', async () => {
    const { db, product, replace, audit } = setup();
    product.findUnique.mockResolvedValue(source([{ target: a }]));
    product.findMany.mockResolvedValueOnce([a]).mockResolvedValue([]);
    await expect(replace([a.id], 1)).resolves.toEqual({ version: 1, items: [a] });
    expect(db.productComplementConfig.updateMany).not.toHaveBeenCalled();
    db.productComplementConfig.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(replace([], 1)).rejects.toMatchObject({ status: 409 });
    await expect(replace([], 1)).resolves.toEqual({ version: 2, items: [] });
    expect(db.productComplement.createMany).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
      before: { version: 1, productIds: [a.id] }, after: { version: 2, productIds: [] },
    }), db);
  });
});
