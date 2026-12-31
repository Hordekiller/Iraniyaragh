import { CatalogController } from './catalog.controller';
import { ProductListQueryDto } from './catalog.dto';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, ProductStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';

const brandRow = { id: 'brand-1', name: 'Brand One', slug: 'brand-one', _count: { products: 2 } };
const categoryRow = { id: 'cat-1', name: 'Category One', slug: 'category-one', parentId: null, _count: { products: 3 }, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-02T00:00:00Z') };
const variant = {
  id: 'variant-1', sku: 'SKU-1', barcode: '123456', title: 'Variant Title', costPrice: 100000n, salePrice: 125000n, weightGrams: 250, status: 'ACTIVE', isActive: true, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-02T00:00:00Z'),
};
const productRow = {
  id: 'product-1', name: 'Product One', slug: 'product-one', description: 'A product', status: ProductStatus.ACTIVE,
  brandId: brandRow.id, categoryId: categoryRow.id, createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-02T00:00:00Z'),
  brand: brandRow, category: categoryRow, variants: [variant],
};
const readyPrimaryMedia = {
  id: 'media-1', kind: 'IMAGE', role: 'PRIMARY', state: 'READY', position: 0,
  altText: 'نمای روبه‌روی محصول', caption: null, width: 1200, height: 800,
  renditions: [
    { objectKey: 'renditions/products/product-1/media-1/v3/card.jpeg', purpose: 'CARD', format: 'jpeg', width: 480, height: 320 },
    { objectKey: 'renditions/products/product-1/media-1/v3/card.webp', purpose: 'CARD', format: 'webp', width: 480, height: 320 },
  ],
};

function createFakeClient(overrides: Record<string, unknown> = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    productUrlKey: { findUnique: vi.fn().mockResolvedValue(null) },
    product: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    promotionTarget: { findFirst: vi.fn().mockResolvedValue(null) },
    productMedia: { count: vi.fn().mockResolvedValue(1) },
    brand: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    category: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ slug: 'category-one' }),
    },
    categoryManualAlias: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn(), update: vi.fn() },
    categorySlugAlias: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn(), create: vi.fn(), delete: vi.fn() },
    auditLog: { create: vi.fn() },
    ...overrides,
  };
}

function buildService() {
  const client = createFakeClient();
  const tx = createFakeClient();
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    product: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    productVariant: { count: vi.fn(), fields: { logisticsMeasuredAt: 'field-reference' } },
    brand: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
    },
    category: {
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn().mockImplementation(async (fn: (c: unknown) => Promise<unknown>) => fn(tx as never)),
  } as never;
  const audit = { record: vi.fn() } as never;
  const idempotency = { run: vi.fn(async ({ execute }: { execute: (client: unknown) => Promise<{ response: unknown }> }) => (await execute(tx)).response) } as never;
  const config = { get: vi.fn().mockReturnValue('https://media.example.com') } as never;
  const service = new CatalogService(prisma, audit, idempotency, config);
  return { client, tx, audit, service, prisma: prisma as unknown as Record<string, unknown> };
}

function knownError(code: string, meta: Record<string, unknown> = { target: ['slug'] }) {
  return new Prisma.PrismaClientKnownRequestError('prisma error', { code, clientVersion: '6.19.3', meta });
}

describe('CatalogService', () => {
  let ctx: ReturnType<typeof buildService>;

  beforeEach(() => {
    ctx = buildService();
  });

  it('counts brands across descendants without applying the selected brand or page', async () => {
    const raw = ctx.prisma.$queryRaw as ReturnType<typeof vi.fn>;
    const brandCounts = [{ brandId: 'brand1', count: 2 }];
    const option = { code: 'size', name: 'Size', optionCode: 'small', label: 'Small' };
    raw.mockResolvedValueOnce([{ id: 'root' }, { id: 'child' }]).mockResolvedValueOnce(brandCounts).mockResolvedValueOnce([option]);
    const controller = new CatalogController(ctx.service, {} as never);
    const query = Object.assign(new ProductListQueryDto(), { brandId: 'unrelated', minPrice: '700', page: 2 });
    const response = await controller.categoryFilters('root', query);
    expect(response.data.brandCounts).toEqual(brandCounts);
    expect(response.data.attributes).toEqual([{ code: 'size', name: 'Size', options: [{ code: 'small', label: 'Small' }] }]);
    expect(raw.mock.calls[1]![0].values).toEqual(expect.arrayContaining(['root', 'child', 700n]));
    expect(raw.mock.calls[1]![0].values).not.toContain('unrelated');
    expect((await ctx.service.categoryFilters('missing')).data).toEqual({ attributes: [], brandCounts: [] });
    for (const filters of [{}, { maxPrice: '100' }, { discounted: 'true' }] as const) {
      raw.mockResolvedValueOnce([{ id: 'root' }]).mockResolvedValueOnce(brandCounts).mockResolvedValueOnce(Array(201).fill(option));
      expect((await ctx.service.categoryFilters('root', filters)).data).toEqual({ attributes: [], brandCounts });
    }
  });

  it('orders public bestseller results by committed sales minus recorded returns, with stable ties', async () => {
    const second = { ...productRow, id: 'product-2', name: 'Product Two', slug: 'product-two', createdAt: new Date('2026-02-01T00:00:00Z') };
    (ctx.prisma.$queryRaw as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: second.id }, { id: productRow.id }]);
    (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([productRow, second]);
    (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(2);

    const result = await ctx.service.listPublicProducts({ sortBy: 'popular', page: 1, perPage: 8 } as never);

    expect(result.data.items.map(item => item.id)).toEqual(['product-2', 'product-1']);
    expect(ctx.prisma.$queryRaw).toHaveBeenCalledOnce();
    expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['product-2', 'product-1'] } } }));
  });

  describe('brand-only product correction', () => {
    const current = { brandId: brandRow.id, version: 3, status: ProductStatus.ACTIVE };
    const nextBrand = { ...brandRow, id: 'brand-2', name: 'Verified Brand', slug: 'verified-brand' };
    beforeEach(() => {
      ctx.tx.product.findFirst.mockResolvedValue(current);
      ctx.tx.product.updateMany.mockResolvedValue({ count: 1 });
      ctx.tx.brand.findFirst.mockResolvedValue({ id: nextBrand.id });
      ctx.tx.product.findUniqueOrThrow.mockResolvedValue({ ...productRow, brandId: nextBrand.id, brand: nextBrand, version: 4 });
    });

    it('changes only brandId and version, with an audited per-product command', async () => {
      const response = await ctx.service.updateProductBrand('actor-1', 'brand-correction-key', productRow.id, { brandId: nextBrand.id, expectedVersion: 3 });
      expect(ctx.tx.$queryRaw).toHaveBeenCalledOnce();
      expect(ctx.tx.brand.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: nextBrand.id }) }));
      expect(ctx.tx.promotionTarget.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ type: 'BRAND', targetId: { in: [brandRow.id, nextBrand.id] }, promotion: expect.objectContaining({ isActive: true }) }) }));
      expect(ctx.tx.product.updateMany).toHaveBeenCalledExactlyOnceWith({ where: { id: productRow.id, version: 3 }, data: { brandId: nextBrand.id, version: { increment: 1 } } });
      expect(ctx.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'catalog.product.brand_updated', entityId: productRow.id, before: { brandId: brandRow.id, version: 3 }, after: { brandId: nextBrand.id, version: 4 } }), ctx.tx);
      expect(response.data.product).toMatchObject({ id: productRow.id, slug: productRow.slug, brandId: nextBrand.id, version: 4, variants: [{ id: variant.id, sku: variant.sku, salePrice: { amount: '125000' } }] });
    });

    it('allows an explicit null without inventing a replacement brand and treats a same-brand command as a no-op', async () => {
      ctx.tx.product.findUniqueOrThrow.mockResolvedValue({ ...productRow, brand: null, brandId: null, version: 4 });
      expect((await ctx.service.updateProductBrand('actor-1', 'remove-brand-key', productRow.id, { brandId: null, expectedVersion: 3 })).data.product.brand).toBeNull();
      expect(ctx.tx.brand.findFirst).not.toHaveBeenCalled();
      expect(ctx.tx.product.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { brandId: null, version: { increment: 1 } } }));
      vi.clearAllMocks();
      await ctx.service.updateProductBrand('actor-1', 'same-brand-key', productRow.id, { brandId: brandRow.id, expectedVersion: 3 });
      expect(ctx.tx.product.updateMany).not.toHaveBeenCalled();
      expect(ctx.tx.promotionTarget.findFirst).not.toHaveBeenCalled();
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });

    it('rejects missing, stale, archived, hidden/missing brands and active brand-linked promotions without a write', async () => {
      const command = () => ctx.service.updateProductBrand('actor-1', 'brand-correction-key', productRow.id, { brandId: nextBrand.id, expectedVersion: 3 });
      ctx.tx.product.findFirst.mockResolvedValueOnce(null);
      await expect(command()).rejects.toBeInstanceOf(NotFoundException);
      ctx.tx.product.findFirst.mockResolvedValueOnce({ ...current, version: 4 });
      await expect(command()).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
      ctx.tx.product.findFirst.mockResolvedValueOnce({ ...current, status: ProductStatus.ARCHIVED });
      await expect(command()).rejects.toBeInstanceOf(UnprocessableEntityException);
      ctx.tx.brand.findFirst.mockResolvedValueOnce(null);
      await expect(command()).rejects.toMatchObject({ response: { code: 'INVALID_REFERENCE' } });
      ctx.tx.promotionTarget.findFirst.mockResolvedValueOnce({ id: 'brand-campaign' });
      await expect(command()).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(ctx.tx.product.updateMany).not.toHaveBeenCalled();
      expect(ctx.audit.record).not.toHaveBeenCalled();
      ctx.tx.product.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(command()).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });
  });

  describe('public product detail', () => {
    it('returns a published product with public variant shape that omits costPrice but keeps salePrice', async () => {
      (ctx.prisma.product.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, variants: [{ ...variant, inventoryUnit: 'PIECE' }], media: [readyPrimaryMedia] });
      const detail = await ctx.service.getPublicProduct('product-one');
      expect(ctx.prisma.product.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            brand: { include: { _count: { select: { products: { where: { status: ProductStatus.ACTIVE } } } } } },
            category: { include: { _count: { select: { products: { where: { status: ProductStatus.ACTIVE } } } } } },
            variants: expect.objectContaining({ where: { isActive: true, status: 'ACTIVE' } }),
          }),
        }),
      );
      expect(detail.data.product.status).toBe('PUBLISHED');
      expect(detail.data.product.variants[0]).toMatchObject({
        sku: 'SKU-1',
        salePrice: { amount: '125000', currency: 'IRR' },
      });
      expect(detail.data.product.variants[0]).not.toHaveProperty('costPrice');
      expect(detail.data.product.variants[0]).not.toHaveProperty('barcode');
      expect(detail.data.product.variants[0]).not.toHaveProperty('inventoryUnit');
      expect(detail.data.product.media).toEqual([
        expect.objectContaining({
          id: 'media-1', kind: 'IMAGE', role: 'PRIMARY', alt: 'نمای روبه‌روی محصول',
          sources: [
            expect.objectContaining({ url: 'https://media.example.com/renditions/products/product-1/media-1/v3/card.jpeg', type: 'image/jpeg' }),
            expect.objectContaining({ url: 'https://media.example.com/renditions/products/product-1/media-1/v3/card.webp', type: 'image/webp' }),
          ],
        }),
      ]);
    });

    it('throws NotFound for a missing or non-active product', async () => {
      (ctx.prisma.product.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      await expect(ctx.service.getPublicProduct('unknown')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('projects persisted inventory units exclusively from staff product detail without guessing missing units', async () => {
    (ctx.prisma.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, variants: [
      { ...variant, inventoryUnit: 'PIECE' }, { ...variant, id: 'variant-2', inventoryUnit: 'MM' }, { ...variant, id: 'legacy' },
    ] });
    const detail = await ctx.service.getAdminProduct(productRow.id);
    expect(detail.data.product.variants[0]?.inventoryUnit).toBe('PIECE');
    expect(detail.data.product.variants[1]?.inventoryUnit).toBe('MM');
    expect(detail.data.product.variants[2]).not.toHaveProperty('inventoryUnit');
  });

  describe('product list projections', () => {
    it('projects actual availability without exposing quantities or querying per product', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        { ...productRow, variants: [{ ...variant, inventory: [{ available: 2 }] }] },
        { ...productRow, id: 'empty', variants: [{ ...variant, inventory: [] }] },
      ]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(2);
      const result = await ctx.service.listPublicProducts({});
      expect(result.data.items.map(item => item.stockStatus)).toEqual(['LOW_STOCK', 'OUT_OF_STOCK']);
      expect(ctx.prisma.product.findMany).toHaveBeenCalledOnce();
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ include: expect.objectContaining({
        variants: expect.objectContaining({ where: { isActive: true, status: 'ACTIVE' }, select: expect.objectContaining({ salePrice: true, inventory: { select: { available: true } } }) }),
      }) }));
      expect(JSON.stringify(result)).not.toContain('available');
      expect(JSON.stringify(result)).not.toContain('inventory');
    });

    it('lists only active products for public queries and omits variants and description', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([{ ...productRow, media: [readyPrimaryMedia] }]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(1);
      const list = await ctx.service.listPublicProducts({});
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ status: { in: [ProductStatus.ACTIVE] } }) }),
      );
      expect(list.data.items[0]).not.toHaveProperty('variants');
      expect(list.data.items[0]).not.toHaveProperty('description');
      expect(list.data.items[0].primaryMedia?.sources).toHaveLength(2);
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ include: expect.objectContaining({ media: expect.objectContaining({ where: expect.objectContaining({ state: 'READY', role: 'PRIMARY', kind: 'IMAGE', altText: { not: null } }) }) }) }),
      );
    });

    it('maps admin DRAFT filter to both DRAFT and INACTIVE rows', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
      await ctx.service.listAdminProducts({ status: 'DRAFT' });
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ status: { in: [ProductStatus.DRAFT, ProductStatus.INACTIVE] } }) }),
      );
    });

    it('retains existing admin filters and pages while counting matching active SKUs across all results', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([productRow]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(2);
      (ctx.prisma.productVariant.count as ReturnType<typeof vi.fn>).mockResolvedValue(5);
      const result = await ctx.service.listAdminProducts({ page: 2, perPage: 1, search: 'Product', status: 'DRAFT', categoryId: 'cat-1', brandId: 'brand-1', sortBy: 'name', sortDir: 'asc', logisticsCompleteness: 'MISSING_PACKING' });
      const base = { status: { in: [ProductStatus.DRAFT, ProductStatus.INACTIVE] }, brandId: 'brand-1', categoryId: 'cat-1', OR: [{ name: { contains: 'Product', mode: 'insensitive' } }, { slug: { contains: 'Product', mode: 'insensitive' } }] };
      const variant = { isActive: true, status: 'ACTIVE', AND: [expect.objectContaining({ inventoryUnit: 'PIECE', OR: expect.arrayContaining([{ packingMeasuredAt: null }, { packingMeasuredAt: { lt: 'field-reference' } }]) })] };
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ...base, variants: { some: variant } }, skip: 1, take: 1, orderBy: [{ name: 'asc' }, { id: 'asc' }] }));
      expect(ctx.prisma.product.count).toHaveBeenCalledWith({ where: { ...base, variants: { some: variant } } });
      expect(ctx.prisma.productVariant.count).toHaveBeenCalledWith({ where: { ...variant, product: { is: base } } });
      expect(result.data).toMatchObject({ meta: { total: 2, page: 2, perPage: 1, pages: 2 }, logisticsSummary: { filter: 'MISSING_PACKING', matchingVariantCount: 5 } });
    });
    it('does not expose completeness counts or apply staff filters to public or ordinary admin lists', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
      expect((await ctx.service.listPublicProducts({ logisticsCompleteness: 'MISSING_EITHER' } as never)).data).not.toHaveProperty('logisticsSummary');
      expect((await ctx.service.listAdminProducts({})).data).not.toHaveProperty('logisticsSummary');
      expect(ctx.prisma.productVariant.count).not.toHaveBeenCalled();
    });

    it('falls back safely for inherited-property sort values at the service boundary', async () => {
      (ctx.prisma.product.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (ctx.prisma.product.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
      await ctx.service.listAdminProducts({ sortBy: 'constructor' as never, sortDir: 'toString' as never });
      expect(ctx.prisma.product.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }),
      );
    });
  });

  describe('product creation', () => {
    it('creates a product with nested variants inside a transaction and records audit', async () => {
      (ctx.tx.product.create as ReturnType<typeof vi.fn>).mockResolvedValue(productRow);
      const created = await ctx.service.createProduct('actor-1', 'unit-create-product', {
        name: 'Product One',
        slug: 'product-one',
        variants: [{ sku: 'SKU-1', costPrice: { amount: '100000', currency: 'IRR' }, salePrice: { amount: '125000', currency: 'IRR' } }],
      });
      expect(created.data.product.variants[0].costPrice).toEqual({ amount: '100000', currency: 'IRR' });
      expect(ctx.audit.record).toHaveBeenCalledTimes(1);
    });

    it('persists an unknown purchase cost as null, never zero', async () => {
      (ctx.tx.product.create as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, variants: [{ ...variant, costPrice: null }] });
      const created = await ctx.service.createProduct('actor-1', 'unit-create-unknown-cost', {
        name: 'Product with unknown cost', slug: 'unknown-cost-product',
        variants: [{ sku: 'SKU-UNKNOWN-COST', costPrice: null, salePrice: { amount: '125000', currency: 'IRR' } }],
      });
      expect(ctx.tx.product.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ variants: { create: [expect.objectContaining({ costPrice: null, salePrice: 125000n })] } }) }));
      expect(created.data.product.variants[0]?.costPrice).toBeNull();
    });

    it('maps a duplicate slug or sku on create to Conflict (P2002)', async () => {
      (ctx.tx.product.create as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2002', { target: ['slug'] }));
      await expect(
        ctx.service.createProduct('actor-1', 'unit-duplicate-product', { name: 'Product One', slug: 'product-one' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('rejects any non-draft status on create so lifecycle checks cannot be bypassed', async () => {
      await expect(
        ctx.service.createProduct('actor-1', 'unit-invalid-product', { name: 'Product One', slug: 'product-one', status: 'PUBLISHED' } as never),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        ctx.service.createProduct('actor-1', 'unit-invalid-archived-product', { name: 'Product Two', slug: 'product-two', status: 'ARCHIVED' } as never),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('product status transitions', () => {
    it('publishes a product with at least one SKU', async () => {
      (ctx.tx.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(productRow);
      (ctx.tx.product.update as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, status: ProductStatus.ACTIVE });
      const result = await ctx.service.changeProductStatus('actor-1', 'unit-publish-status', 'product-1', { action: 'publish' });
      expect(result.data.product.status).toBe('PUBLISHED');
    });

    it('maps INACTIVE to DRAFT for the api status model', async () => {
      (ctx.tx.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(productRow);
      (ctx.tx.product.update as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, status: ProductStatus.INACTIVE });
      const result = await ctx.service.changeProductStatus('actor-1', 'unit-unpublish-status', 'product-1', { action: 'unpublish' });
      expect(result.data.product.status).toBe('DRAFT');
    });

    it('rejects publishing a product without any active SKU', async () => {
      (ctx.tx.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ ...productRow, variants: [] });
      await expect(ctx.service.changeProductStatus('actor-1', 'unit-no-sku-status', 'product-1', { action: 'publish' })).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects publishing without exactly one ready primary image', async () => {
      (ctx.tx.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(productRow);
      (ctx.tx.productMedia.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
      await expect(
        ctx.service.changeProductStatus('actor-1', 'unit-no-primary-media', 'product-1', { action: 'publish' }),
      ).rejects.toMatchObject({ response: { code: 'MEDIA_PRIMARY_REQUIRED' } });
      expect(ctx.tx.product.update).not.toHaveBeenCalled();
    });

    it('throws NotFound for a missing product', async () => {
      (ctx.tx.product.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      await expect(ctx.service.changeProductStatus('actor-1', 'unit-missing-status', 'product-1', { action: 'unpublish' })).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('brand mutations', () => {
    it('creates a brand and records audit', async () => {
      (ctx.tx.brand.create as ReturnType<typeof vi.fn>).mockResolvedValue(brandRow);
      const result = await ctx.service.createBrand('actor-1', 'unit-create-brand', { name: 'Brand One', slug: 'brand-one' });
      expect(result.data.brand.productCount).toBe(2);
      expect(ctx.audit.record).toHaveBeenCalledWith(expect.any(Object), ctx.tx);
    });

    it('maps a duplicate brand slug to Conflict on create', async () => {
      (ctx.tx.brand.create as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2002', { target: ['slug'] }));
      await expect(ctx.service.createBrand('actor-1', 'unit-duplicate-brand', { name: 'Brand One', slug: 'brand-one' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('updates a brand and maps a missing id to NotFound (P2025)', async () => {
      (ctx.tx.brand.update as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2025'));
      await expect(ctx.service.updateBrand('actor-1', 'missing', { name: 'Brand One' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('prevents a brand URL change before touching the record', async () => {
      (ctx.tx.brand.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ slug: 'brand-one' });
      await expect(ctx.service.updateBrand('actor-1', 'brand-1', { slug: 'taken' })).rejects.toMatchObject({ response: { code: 'IMMUTABLE_PUBLIC_SLUG' } });
      expect(ctx.tx.brand.update).not.toHaveBeenCalled();
    });
  });

  describe('category mutations', () => {
    it('registers a verified historical alias once with audit evidence', async () => {
      (ctx.tx.category.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'cat-1', slug: 'current' });
      (ctx.tx.category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      const input = { slug: 'old-category', evidence: 'Verified against archived catalog export.' };
      const created = await ctx.service.registerCategoryHistoricalAlias('actor-1', 'alias-key-1', 'cat-1', input);
      expect(created.data).toEqual({ slug: 'old-category', canonicalSlug: 'current', created: true });
      expect(ctx.tx.categorySlugAlias.create).toHaveBeenCalledWith({ data: { slug: 'old-category', categoryId: 'cat-1' } });
      expect(ctx.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'catalog.category.historical_alias_registered', after: expect.objectContaining({ evidence: input.evidence }) }), ctx.tx);
      (ctx.tx.categorySlugAlias.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ categoryId: 'cat-1' });
      const repeated = await ctx.service.registerCategoryHistoricalAlias('actor-1', 'alias-key-2', 'cat-1', input);
      expect(repeated.data.created).toBe(false);
      expect(ctx.tx.categorySlugAlias.create).toHaveBeenCalledTimes(1);
      expect(ctx.audit.record).toHaveBeenCalledTimes(1);
    });

    it('rejects historical aliases owned by another category', async () => {
      (ctx.tx.category.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'cat-1', slug: 'current' });
      (ctx.tx.category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      (ctx.tx.categorySlugAlias.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ categoryId: 'cat-2' });
      await expect(ctx.service.registerCategoryHistoricalAlias('actor-1', 'alias-key-3', 'cat-1', { slug: 'owned', evidence: 'Verified against archived catalog export.' })).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.tx.categorySlugAlias.create).not.toHaveBeenCalled();
    });

    it('rejects empty mapping evidence before writing an alias', async () => {
      await expect(ctx.service.registerCategoryHistoricalAlias('actor-1', 'alias-key-4', 'cat-1', { slug: 'old-category', evidence: '              ' })).rejects.toMatchObject({ status: 400 });
      expect(ctx.tx.categorySlugAlias.create).not.toHaveBeenCalled();
    });
    it('distinguishes protected URLs from revoked manual mappings in staff status', async () => {
      const revokedAt = new Date('2026-12-04T00:00:00Z');
      ctx.tx.category.findUnique
        .mockResolvedValueOnce({ slug: 'canonical', manualAliases: [], slugAliases: [{ slug: 'old-category' }] })
        .mockResolvedValueOnce({
          slug: 'canonical',
          manualAliases: [{ evidence: 'Verified archived catalog.', revokedAt, revokeReason: 'Historical scope differs.' }],
          slugAliases: [],
        });
      await expect(ctx.service.getCategoryHistoricalAlias('cat-1', 'old-category')).resolves.toMatchObject({
        data: { status: 'protected', canonicalSlug: 'canonical', evidence: null },
      });
      await expect(ctx.service.getCategoryHistoricalAlias('cat-1', 'manual-old')).resolves.toMatchObject({
        data: { status: 'revoked', canonicalSlug: 'canonical', revokedAt: revokedAt.toISOString(), revokeReason: 'Historical scope differs.' },
      });
    });

    it('refuses a missing, malformed or inconsistent alias status', async () => {
      ctx.tx.category.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          slug: 'canonical',
          manualAliases: [{ revokedAt: new Date('2026-12-04T00:00:00Z') }],
          slugAliases: [{ slug: 'old-category' }],
        });
      await expect(ctx.service.getCategoryHistoricalAlias('cat-1', 'https://example.com')).rejects.toBeInstanceOf(NotFoundException);
      await expect(ctx.service.getCategoryHistoricalAlias('cat-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
      await expect(ctx.service.getCategoryHistoricalAlias('cat-1', 'old-category')).rejects.toBeInstanceOf(ConflictException);
    });

    it('revokes only the selected manual routing record and audits the command once', async () => {
      const reason = 'Historical scope no longer matches.';
      ctx.tx.categoryManualAlias.findUnique
        .mockResolvedValueOnce({ categoryId: 'cat-1', revokedAt: null })
        .mockResolvedValueOnce({ categoryId: 'cat-1', revokedAt: new Date() });
      ctx.tx.categorySlugAlias.findUnique.mockResolvedValueOnce({ categoryId: 'cat-1' });
      await expect(ctx.service.revokeCategoryHistoricalAlias('actor-1', 'revoke-key-1', 'cat-1', 'old-category', { reason })).resolves.toEqual({
        data: { slug: 'old-category', revoked: true },
      });
      await expect(ctx.service.revokeCategoryHistoricalAlias('actor-1', 'revoke-key-2', 'cat-1', 'old-category', { reason })).resolves.toEqual({
        data: { slug: 'old-category', revoked: false },
      });
      expect(ctx.tx.categorySlugAlias.delete).toHaveBeenCalledExactlyOnceWith({ where: { slug: 'old-category', categoryId: 'cat-1' } });
      expect(ctx.tx.categoryManualAlias.update).toHaveBeenCalledExactlyOnceWith({
        where: { slug: 'old-category', categoryId: 'cat-1' }, data: { revokedAt: expect.any(Date), revokeReason: reason },
      });
      expect(ctx.audit.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        action: 'catalog.category.historical_alias_revoked', after: { slug: 'old-category', reason },
      }), ctx.tx);
    });

    it('rejects wrong-owner, protected and inconsistent revocation without deleting a routing record', async () => {
      const reason = { reason: 'Historical scope no longer matches.' };
      ctx.tx.categorySlugAlias.findUnique
        .mockResolvedValueOnce({ categoryId: 'other' })
        .mockResolvedValueOnce({ categoryId: 'cat-1' });
      ctx.tx.categoryManualAlias.findUnique
        .mockResolvedValueOnce({ categoryId: 'other', revokedAt: null })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ categoryId: 'cat-1', revokedAt: null });
      const revoke = () => ctx.service.revokeCategoryHistoricalAlias('actor-1', 'revoke-key-1', 'cat-1', 'old-category', reason);
      await expect(ctx.service.revokeCategoryHistoricalAlias('actor-1', 'revoke-key-1', 'cat-1', 'old-category', { reason: '  ' })).rejects.toMatchObject({ status: 400 });
      await expect(revoke()).rejects.toBeInstanceOf(NotFoundException);
      await expect(revoke()).rejects.toBeInstanceOf(ConflictException);
      await expect(revoke()).rejects.toMatchObject({ response: { message: 'Manual alias state is inconsistent.' } });
      expect(ctx.tx.categorySlugAlias.delete).not.toHaveBeenCalled();
      expect(ctx.audit.record).not.toHaveBeenCalled();
    });

    it('rejects registrations against a revoked reservation, category ID, or former owner', async () => {
      const input = { slug: 'old-category', evidence: 'Verified archived catalog.' };
      ctx.tx.categoryManualAlias.findUnique
        .mockResolvedValueOnce({ categoryId: 'cat-1', revokedAt: new Date() })
        .mockResolvedValueOnce({ categoryId: 'other', revokedAt: null });
      ctx.tx.category.findFirst.mockResolvedValue({ slug: 'canonical' });
      ctx.tx.category.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: input.slug });
      const register = () => ctx.service.registerCategoryHistoricalAlias('actor-1', 'alias-key-1', 'cat-1', input);
      for (let attempt = 0; attempt < 3; attempt += 1) await expect(register()).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.tx.categorySlugAlias.create).not.toHaveBeenCalled();
    });

    it('creates a category and records audit', async () => {
      (ctx.tx.category.create as ReturnType<typeof vi.fn>).mockResolvedValue({ ...categoryRow, children: [] });
      const result = await ctx.service.createCategory('actor-1', 'unit-create-category', { name: 'Category One', slug: 'category-one' });
      expect(result.data.category.slug).toBe('category-one');
      expect(ctx.audit.record).toHaveBeenCalledWith(expect.any(Object), ctx.tx);
    });

    it('maps a duplicate category slug to Conflict on create', async () => {
      (ctx.tx.category.create as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2002', { target: ['slug'] }));
      await expect(ctx.service.createCategory('actor-1', 'unit-duplicate-category', { name: 'Category One', slug: 'category-one' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('updates a category and maps a missing id to NotFound (P2025)', async () => {
      (ctx.tx.category.update as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2025'));
      await expect(ctx.service.updateCategory('actor-1', 'missing', { name: 'Category One' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('maps a duplicate category slug to Conflict on update', async () => {
      (ctx.tx.category.update as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2002', { target: ['slug'] }));
      await expect(ctx.service.updateCategory('actor-1', 'cat-1', { slug: 'taken' })).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects moving a category under itself or one of its descendants', async () => {
      (ctx.tx.category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ parentId: 'cat-1' });
      await expect(
        ctx.service.updateCategory('actor-1', 'cat-1', { parentId: 'child-1' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ctx.tx.category.update).not.toHaveBeenCalled();
    });

    it('rejects a missing parent before updating the hierarchy', async () => {
      (ctx.tx.category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
      await expect(
        ctx.service.updateCategory('actor-1', 'cat-1', { parentId: 'missing' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(ctx.tx.category.update).not.toHaveBeenCalled();
    });

    it('maps an invalid parent reference to a stable unprocessable response', async () => {
      (ctx.tx.category.create as ReturnType<typeof vi.fn>).mockRejectedValue(knownError('P2003', { field_name: 'parentId' }));
      await expect(
        ctx.service.createCategory('actor-1', 'unit-invalid-parent', { name: 'Category One', slug: 'category-one', parentId: 'missing' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });
  });

  describe('read queries', () => {
    it('lists brand summaries with product counts', async () => {
      (ctx.prisma.brand.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([brandRow]);
      const list = await ctx.service.listBrands();
      expect(ctx.prisma.brand.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ include: { imageAsset: { include: { renditions: true } }, _count: { select: { products: { where: expect.objectContaining({ status: ProductStatus.ACTIVE }) } } } } }),
      );
      expect(list.data.items[0]).toMatchObject({ id: 'brand-1', productCount: 2 });
    });

    it('lists category summaries with product counts', async () => {
      (ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([categoryRow]);
      const list = await ctx.service.listCategories();
      expect(ctx.prisma.category.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ include: { imageAsset: { include: { renditions: true } }, _count: { select: { products: { where: expect.objectContaining({ status: ProductStatus.ACTIVE }) } } } } }),
      );
      expect(list.data.items[0]).toMatchObject({ id: 'cat-1', productCount: 3 });
    });

    it('projects the ready category thumbnail from actual rendition rows, keeping the full image and legacy fallbacks', async () => {
      const full = { purpose: 'DETAIL_LG', format: 'jpeg', objectKey: 'custom/full image.jpeg', width: 1200, height: 1000 };
      const card = { purpose: 'CARD', format: 'webp', objectKey: 'custom/card.webp', width: 480, height: 400 };
      const thumb = { purpose: 'THUMBNAIL', format: 'webp', objectKey: 'custom/selected thumb.webp', width: 160, height: 133 };
      const jpeg = { ...thumb, format: 'jpeg', objectKey: 'custom/thumb.jpeg' };
      (ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
        { ...categoryRow, id: 'ready', imageAsset: { state: 'READY', renditions: [full, jpeg, card, thumb] } },
        { ...categoryRow, id: 'jpeg', imageAsset: { state: 'READY', renditions: [full, jpeg, card] } },
        { ...categoryRow, id: 'card', imageAsset: { state: 'READY', renditions: [full, card] } },
        { ...categoryRow, id: 'legacy', imageAsset: { state: 'READY', renditions: [full] } },
        { ...categoryRow, id: 'not-ready', imageAsset: { state: 'PROCESSING', renditions: [thumb, full] } },
        { ...categoryRow, id: 'missing' },
      ]);
      const [ready, fallbackJpeg, fallbackCard, legacy, processing, missing] = (await ctx.service.listCategories()).data.items;
      expect(ready).toMatchObject({ image: { url: expect.stringMatching(/custom\/full%20image\.jpeg$/), width: 1200, height: 1000 }, thumbnail: { url: expect.stringMatching(/custom\/selected%20thumb\.webp$/), width: 160, height: 133 } });
      expect(fallbackJpeg!.thumbnail?.url).toMatch(/custom\/thumb\.jpeg$/);
      expect(fallbackCard!.thumbnail?.url).toMatch(/custom\/card\.webp$/);
      expect(legacy).toMatchObject({ image: { width: 1200 }, thumbnail: null });
      expect(processing).toMatchObject({ image: null, thumbnail: null });
      expect(missing).toMatchObject({ image: null, thumbnail: null });
    });

    it('keeps demo catalog editable in admin lists while public lists filter it', async () => {
      (ctx.prisma.brand.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([brandRow]);
      (ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([categoryRow]);
      await ctx.service.listBrands();
      await ctx.service.listCategories();
      expect((ctx.prisma.brand.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0].where).not.toEqual({});
      expect((ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0].where).not.toEqual({});
      await ctx.service.listBrands(true);
      await ctx.service.listCategories(true);
      expect((ctx.prisma.brand.findMany as ReturnType<typeof vi.fn>).mock.calls[1][0].where).toEqual({});
      expect((ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mock.calls[1][0].where).toEqual({});
    });

    it('loads category SEO by id for staff while public slug lookup keeps demo categories hidden', async () => {
      const seo = { seoTitle: null, seoDescription: null, seoOgTitle: null, seoOgDescription: null, seoIntro: null, seoBodyHtml: '<p>Guide</p>', seoFaq: [], guides: [] };
      (ctx.prisma.category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(seo);
      (ctx.prisma.category.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      expect((await ctx.service.getAdminCategorySeo('seed_demo_category')).data.seoBodyHtml).toBe('<p>Guide</p>');
      expect(ctx.prisma.category.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'seed_demo_category' } }));
      await expect(ctx.service.getCategorySeo('demo-tools')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('builds a category tree rooted at top-level nodes', async () => {
      const parent = { id: 'parent', name: 'Parent', slug: 'parent', parentId: null, createdAt: new Date(), updatedAt: new Date(), children: [] };
      const child = { id: 'child', name: 'Child', slug: 'child', parentId: 'parent', createdAt: new Date(), updatedAt: new Date(), children: [] };
      (ctx.prisma.category.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([parent, child]);
      const tree = await ctx.service.categoryTree();
      expect(tree.data.tree).toHaveLength(1);
      expect(tree.data.tree[0].children.map(c => c.id)).toContain('child');
    });
  });
});
