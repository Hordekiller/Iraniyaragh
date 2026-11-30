import { describe, expect, it, vi } from 'vitest';
import { SeoBulkService } from './seo-bulk.service';

const rows = [
  { id: 'p1', name: 'لولای کابینت مدل یک', slug: 'hinge-one', seoTitle: 'عنوان تأییدشده', seoDescription: null, version: 4, updatedAt: new Date('2026-11-30T00:00:00Z'), brand: { name: 'برند واقعی' }, category: { name: 'لولا' } },
  { id: 'p2', name: 'ریل کشو مدل دو', slug: 'rail-two', seoTitle: null, seoDescription: null, version: 2, updatedAt: new Date('2026-11-30T00:00:00Z'), brand: null, category: { name: 'ریل کشو' } },
];
const input = { kind: 'products' as const, mode: 'generate' as const, ids: ['p2', 'p1'], fields: ['seoTitle', 'seoDescription'] as Array<'seoTitle' | 'seoDescription'> };

function harness() {
  const tx = { product: { findMany: vi.fn(async () => rows), updateMany: vi.fn(async () => ({ count: 1 })) }, category: { findMany: vi.fn(), updateMany: vi.fn() }, brand: { findMany: vi.fn(), updateMany: vi.fn() } };
  const prisma = { product: { findMany: vi.fn(async () => rows) }, category: { findMany: vi.fn() }, brand: { findMany: vi.fn() } };
  const audit = { record: vi.fn() };
  const idempotency = { run: vi.fn(async ({ execute }: { execute: (client: typeof tx) => Promise<{ response: unknown }> }) => (await execute(tx)).response) };
  const service = new SeoBulkService(prisma as never, audit as never, idempotency as never);
  return { service, prisma, tx, audit, idempotency };
}

describe('bounded SEO bulk approval', () => {
  it('previews only selected rows and preserves reviewed metadata', async () => {
    const { service, prisma } = harness();
    const preview = (await service.preview(input)).data;
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 25, where: { id: { in: ['p1', 'p2'] } } }));
    expect(preview.proposals).toHaveLength(2);
    expect(preview.proposals[0]).toMatchObject({ id: 'p1', nextTitle: 'عنوان تأییدشده', changedFields: ['seoDescription'] });
    expect(preview.proposals[0]?.nextDescription).toContain('برند واقعی');
    expect(preview.proposals[1]).toMatchObject({ id: 'p2', nextTitle: 'ریل کشو مدل دو', changedFields: ['seoTitle', 'seoDescription'] });
  });

  it('keeps the approval digest stable when selected IDs or fields arrive in another order', async () => {
    const { service } = harness();
    const first = (await service.preview(input)).data;
    const reordered = (await service.preview({ ...input, ids: [...input.ids].reverse(), fields: [...input.fields].reverse() })).data;
    expect(reordered.previewDigest).toBe(first.previewDigest);
  });

  it('rejects a stale preview before any catalog writes', async () => {
    const { service, tx, audit } = harness();
    await expect(service.apply('actor', 'bulk-command-1', { ...input, previewDigest: '0'.repeat(64) })).rejects.toMatchObject({ status: 409 });
    expect(tx.product.updateMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('applies the exact approved proposal with version guards and one audit record', async () => {
    const { service, tx, audit } = harness();
    const preview = (await service.preview(input)).data;
    const result = await service.apply('actor', 'bulk-command-2', { ...input, previewDigest: preview.previewDigest });
    expect(result).toEqual({ data: { appliedCount: 2, previewDigest: preview.previewDigest } });
    expect(tx.product.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', version: 4 }, data: { seoDescription: expect.stringContaining('برند واقعی'), version: { increment: 1 } } });
    expect(audit.record).toHaveBeenCalledOnce();
  });

  it('rejects a selection larger than the bounded batch', async () => {
    const { service } = harness();
    await expect(service.preview({ ...input, ids: Array.from({ length: 26 }, (_, index) => `p${index}`) })).rejects.toMatchObject({ status: 400 });
  });

  it.each(['categories', 'brands'] as const)('resets reviewed %s metadata only after an exact preview', async kind => {
    const { service, prisma, tx, audit } = harness();
    const row = { id: 'c1', name: 'لولا', slug: 'hinges', seoTitle: 'عنوان قدیمی', seoDescription: 'شرح قدیمی', updatedAt: new Date('2026-11-30T00:00:00Z') };
    const model = kind === 'categories' ? prisma.category : prisma.brand;
    const txModel = kind === 'categories' ? tx.category : tx.brand;
    model.findMany.mockResolvedValue([row]);
    txModel.findMany.mockResolvedValue([row]);
    txModel.updateMany.mockResolvedValue({ count: 1 });
    const selection = { kind, mode: 'reset' as const, ids: ['c1'], fields: ['seoTitle', 'seoDescription'] as Array<'seoTitle' | 'seoDescription'> };
    const preview = (await service.preview(selection)).data;
    expect(preview.proposals[0]).toMatchObject({ nextTitle: null, nextDescription: null, changedFields: ['seoTitle', 'seoDescription'] });
    await service.apply('staff', `reset-${kind}`, { ...selection, previewDigest: preview.previewDigest });
    expect(txModel.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', updatedAt: row.updatedAt }, data: { seoTitle: null, seoDescription: null } });
    expect(audit.record).toHaveBeenCalledOnce();
  });
});
