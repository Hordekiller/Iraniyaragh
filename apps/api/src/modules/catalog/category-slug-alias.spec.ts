import { describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';

function harness(owner: string | null = null) {
  const category = { id: 'real-category', name: 'لولا', slug: 'new-hinges', parentId: null, createdAt: new Date(), updatedAt: new Date(), imageAssetId: null, imageAlt: null, shopOrder: 0, shopFeatured: false, seoTitle: null, seoDescription: null, seoFocusKeyword: null, seoOgTitle: null, seoOgDescription: null, seoIntro: null, seoBodyHtml: null, seoFaq: [] };
  const tx = {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 1),
    category: { findUniqueOrThrow: vi.fn(async () => ({ slug: 'old-hinges' })), update: vi.fn(async () => category) },
    categoryManualAlias: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
    categorySlugAlias: { findUnique: vi.fn(async () => owner ? { categoryId: owner } : null), delete: vi.fn(async () => ({})), upsert: vi.fn(async () => ({})) },
  };
  const prisma = { $transaction: vi.fn(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx)), categorySlugAlias: { findUnique: vi.fn(async () => ({ category: { id: category.id, slug: category.slug } })) }, category: { findFirst: vi.fn(async () => ({ id: category.id })) } };
  const audit = { record: vi.fn(async () => undefined) };
  return { service: new CatalogService(prisma as never, audit as never, {} as never), tx, prisma, audit };
}

describe('historical category slugs', () => {
  it('records a rename in the same transaction and resolves to the current slug', async () => {
    const { service, tx, audit } = harness();
    await service.updateCategory('staff', 'real-category', { slug: 'new-hinges' });
    expect(tx.categorySlugAlias.upsert).toHaveBeenCalledWith({ where: { slug: 'old-hinges' }, create: { slug: 'old-hinges', categoryId: 'real-category' }, update: { categoryId: 'real-category' } });
    expect(tx.category.update).toHaveBeenCalledOnce();
    expect(audit.record).toHaveBeenCalledOnce();
    expect(await service.resolveCategoryAlias('old-hinges')).toEqual({ data: { slug: 'new-hinges' } });
  });

  it('refuses a historical slug owned by another category', async () => {
    const { service, tx } = harness('different-category');
    await expect(service.updateCategory('staff', 'real-category', { slug: 'new-hinges' })).rejects.toMatchObject({ status: 409 });
    expect(tx.category.update).not.toHaveBeenCalled();
  });

  it('rejects unsafe alias inputs', async () => {
    const { service, prisma } = harness();
    await expect(service.resolveCategoryAlias('https://evil.example')).rejects.toMatchObject({ status: 404 });
    expect(prisma.categorySlugAlias.findUnique).not.toHaveBeenCalled();
  });
});
