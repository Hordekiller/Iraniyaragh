import { describe, expect, it, vi } from 'vitest';
import { SeoAuditService } from './seo-audit.service';
import type { SeoAuditQueryDto } from './seo-audit.dto';

const query = (kind: SeoAuditQueryDto['kind'], issue: SeoAuditQueryDto['issue']): SeoAuditQueryDto => ({ kind, issue, page: 1, perPage: 10 });

function harness() {
  const model = () => ({ findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) });
  const prisma = { product: model(), category: model(), brand: model(), blogPost: model(), $queryRaw: vi.fn().mockResolvedValue([]) };
  return { prisma, service: new SeoAuditService(prisma as never) };
}

describe('on-demand SEO audit', () => {
  it('limits published product results and reports the source as database', async () => {
    const { prisma, service } = harness();
    prisma.product.findMany.mockResolvedValue([{ id: 'p', name: 'لولا', slug: 'hinge', seoTitle: null, seoDescription: 'متن تأییدشده' }]);
    prisma.product.count.mockResolvedValueOnce(1).mockResolvedValue(0);
    const result = await service.list(query('products', 'automatic_title'));
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 10, skip: 0, where: { AND: [expect.objectContaining({ status: 'ACTIVE', variants: { some: { isActive: true, status: 'ACTIVE' } } }), expect.any(Object)] } }));
    expect(result.data).toMatchObject({ source: 'database', meta: { total: 1 }, items: [{ id: 'p', titleSource: 'automatic', descriptionSource: 'manual' }] });
  });

  it.each(['categories', 'brands', 'blog'] as const)('queries only a page of %s and maps metadata sources', async kind => {
    const { prisma, service } = harness();
    const model = kind === 'blog' ? prisma.blogPost : prisma[kind === 'categories' ? 'category' : 'brand'];
    model.findMany.mockResolvedValue([{ id: 'x', name: 'گروه', title: 'مقاله', slug: 'x', seoTitle: 'عنوان', seoDescription: null }]);
    model.count.mockResolvedValueOnce(1).mockResolvedValue(0);
    const result = await service.list({ ...query(kind, 'missing_content'), search: 'متن', page: 2, perPage: 5 });
    expect(model.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 5, skip: 5 }));
    expect(result.data.items[0]).toMatchObject({ titleSource: 'manual', descriptionSource: 'automatic' });
    expect(result.data.meta).toMatchObject({ page: 2, total: 1 });
  });

  it('keeps duplicate counts scoped to the selected issue and paginates SQL results', async () => {
    const { prisma, service } = harness();
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'p', name: 'لولا', slug: 'hinge', seoTitle: 'عنوان', seoDescription: null }]).mockResolvedValueOnce([{ total: 3n }]);
    const result = await service.list({ ...query('products', 'duplicate_title'), search: 'لولا' });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(result.data.counts.duplicate_title).toBe(3);
    expect(result.data.counts.automatic_title).toBeNull();
    expect(result.data.meta.total).toBe(3);
    expect(result.data.items).toHaveLength(1);
  });
});
