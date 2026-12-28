import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogService } from './catalog.service';
import { createPublicCatalogEtag } from './public-catalog-cache.interceptor';
import { CatalogIdempotencyService } from './catalog-idempotency.service';

describe.sequential('CatalogService database integration', () => {
  const runId = randomUUID().replaceAll('-', '').slice(0, 20);
  const requestIdPrefix = `catinteg-${runId}`;
  const prisma = new PrismaService();
  const auditLog = new AuditLogService(prisma);
  const idempotency = new CatalogIdempotencyService(prisma);
  const catalog = new CatalogService(prisma, auditLog, idempotency);
  let connected = false;
  let actorId = '';
  let actorRoleId = '';
  let brandId = '';
  let categoryId = '';
  let childCategoryId = '';

  const brandName = `Integration Brand ${runId}`;
  const brandSlug = `integration-brand-${runId}`;
  const categoryName = `Integration Category ${runId}`;
  const categorySlug = `integration-category-${runId}`;
  const childSlug = `integration-child-${runId}`;
  const productSlug = `integration-product-${runId}`;
  const key = (name: string) => `catalog-${name}-${runId}`;

  beforeAll(async () => {
    assertIsolatedTestDatabase({
      databaseUrl: process.env.DATABASE_URL,
      nodeEnvironment: process.env.NODE_ENV,
    });

    await prisma.$connect();
    connected = true;

    const actor = await prisma.user.create({
      data: {
        mobile: `+989${runId.replace(/\D/g, '').padStart(9, '0').slice(0, 9)}`,
        status: 'ACTIVE',
        isMobileVerified: true,
        createdAt: new Date(Date.now() - 60_000),
        mobileVerifiedAt: new Date(),
      },
    });
    actorId = actor.id;

    const role = await prisma.role.create({
      data: { key: `cat-it-${runId}`, name: `Catalog integration ${runId}` },
    });
    actorRoleId = role.id;
    await prisma.userRole.create({
      data: { userId: actorId, roleId: role.id, assignedById: actorId },
    });

    const brand = await prisma.brand.create({
      data: { name: brandName, slug: brandSlug },
    });
    brandId = brand.id;

    const category = await prisma.category.create({
      data: { name: categoryName, slug: categorySlug },
    });
    categoryId = category.id;

    const child = await prisma.category.create({
      data: { name: `${categoryName} Child`, slug: childSlug, parentId: categoryId },
    });
    childCategoryId = child.id;
  });

  afterAll(async () => {
    if (!connected) return;

    const runProductSlugs = [productSlug, `publishable-${runId}`, `no-cost-${runId}`, `no-variant-${runId}`, `create-published-no-sku-${runId}`];

    await prisma.productMedia.deleteMany({
      where: { createdById: actorId },
    });
    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
    await prisma.productVariant.deleteMany({
      where: { product: { slug: { in: runProductSlugs } } },
    });
    await prisma.product.deleteMany({ where: { slug: { in: runProductSlugs } } });
    await prisma.category.deleteMany({
      where: { id: { in: [childCategoryId, categoryId] } },
    });
    await prisma.brand.deleteMany({ where: { id: brandId } });
    await prisma.userRole.deleteMany({ where: { roleId: actorRoleId } });
    await prisma.role.deleteMany({ where: { id: actorRoleId } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('builds a nested category tree that reflects parent-child relationships', async () => {
    const tree = await catalog.categoryTree();
    const root = tree.data.tree.find((c) => c.id === categoryId);
    expect(root).toBeDefined();
    expect(root!.children.map((c) => c.id)).toContain(childCategoryId);
    expect(root!.createdAt).toBeTruthy();
  });

  it('rejects moving a category beneath its descendant', async () => {
    await expect(
      catalog.updateCategory(actorId, categoryId, { parentId: childCategoryId }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(prisma.category.findUniqueOrThrow({ where: { id: categoryId } })).resolves.toMatchObject({ parentId: null });
  });

  it('lists brand summaries with a product count', async () => {
    const list = await catalog.listBrands();
    expect(list.data.items.find((b) => b.id === brandId)).toMatchObject({
      name: brandName,
      slug: brandSlug,
      productCount: 0,
    });
  });

  it('creates a product with integer-rial money variants and persists BigInt prices', async () => {
    const created = await catalog.createProduct(actorId, key('create-product'), {
      name: 'Integration Product',
      slug: productSlug,
      brandId,
      categoryId,
      variants: [
        {
          sku: `CAT-SKU-${runId}`,
          costPrice: { amount: '100000', currency: 'IRR' },
          salePrice: { amount: '125000', currency: 'IRR' },
          weightGrams: 250,
        },
      ],
    });

    const product = created.data.product;
    expect(product.brand).toMatchObject({ id: brandId });
    expect(product.category).toMatchObject({ id: categoryId });
    expect(product.status).toBe('DRAFT');
    expect(product.variants).toHaveLength(1);
    expect(product.variants[0]).toMatchObject({
      costPrice: { amount: '100000', currency: 'IRR' },
      salePrice: { amount: '125000', currency: 'IRR' },
      weightGrams: 250,
      isActive: true,
    });

    const persisted = await prisma.productVariant.findUniqueOrThrow({
      where: { sku: `CAT-SKU-${runId}` },
    });
    expect(persisted.costPrice).toBe(100000n);
    expect(persisted.salePrice).toBe(125000n);
  });

  it('records measured SKU logistics privately, preserves legacy compatibility, and invalidates stale evidence', async () => {
    const current = await prisma.productVariant.findUniqueOrThrow({ where: { sku: `CAT-SKU-${runId}` } });
    const updated = await catalog.updateVariant(actorId, current.id, {
      expectedVersion: current.version,
      weightGrams: 250,
      lengthMm: 207,
      widthMm: 80,
      heightMm: 40,
      shippingClass: 'LONG',
      verifyLogistics: true,
    });
    expect(updated.data.variant.logistics).toMatchObject({
      lengthMm: 207, widthMm: 80, heightMm: 40, shippingClass: 'LONG', measurementStatus: 'VERIFIED',
    });
    expect(updated.data.variant.dimensions).toEqual({ lengthCm: undefined, widthCm: 8, heightCm: 4 });
    await expect(catalog.updateVariant(actorId, current.id, {
      expectedVersion: current.version, lengthMm: 210,
    })).rejects.toBeInstanceOf(ConflictException);
    const unrelated = await prisma.productVariant.update({ where: { id: current.id }, data: { title: 'Unrelated legacy edit' } });
    expect(unrelated.logisticsMeasuredAt).not.toBeNull();
    await expect(prisma.productVariant.update({
      where: { id: current.id }, data: { lengthCm: 25, lengthMm: 251 },
    })).rejects.toThrow();
    const legacy = await prisma.productVariant.update({
      where: { id: current.id }, data: { lengthCm: 25 },
    });
    expect(legacy).toMatchObject({ lengthMm: 250, lengthCm: 25, logisticsMeasuredAt: null });
    await expect(prisma.productVariant.update({
      where: { id: current.id }, data: { weightGrams: 0, logisticsMeasuredAt: new Date() },
    })).rejects.toThrow();
    const detail = await catalog.getAdminProduct(current.productId);
    expect(detail.data.product.variants[0]?.logistics).toMatchObject({
      lengthMm: 250, measurementStatus: 'UNVERIFIED', measuredAt: null,
    });
  });

  it('attests complete factory packaging with staff version checks and invalidates on legacy unit/measurement changes', async () => {
    const existing = await prisma.productVariant.findUniqueOrThrow({ where: { sku: `CAT-SKU-${runId}` } });
    const base = await catalog.updateVariant(actorId, existing.id, {
      expectedVersion: existing.version, weightGrams: 250, lengthMm: 250, widthMm: 80, heightMm: 40,
      shippingClass: 'LONG', verifyLogistics: true,
    });
    const packing = {
      factoryPack: { units: 2, measurement: { grossGrams: 600, lengthMm: 260, widthMm: 170, heightMm: 50 } },
      carton: { units: 5, containsFactoryPacks: false, measurement: { grossGrams: 1400, lengthMm: 500, widthMm: 100, heightMm: 100 } },
      handling: { orientation: 'FIXED', stacking: 'SINGLE_LAYER_ONLY', mixing: 'SAME_GROUP', compatibilityGroup: 'hardware' },
      verify: true,
    } as const;
    const attested = await catalog.updateVariant(actorId, existing.id, { expectedVersion: base.data.variant.version!, packing });
    expect(attested.data.variant.packing).toMatchObject({
      factoryPack: packing.factoryPack, carton: packing.carton, handling: packing.handling, measurementStatus: 'VERIFIED',
    });
    await expect(catalog.updateVariant(actorId, existing.id, { expectedVersion: base.data.variant.version!, packing }))
      .rejects.toBeInstanceOf(ConflictException);
    await expect(catalog.updateVariant(actorId, existing.id, { expectedVersion: attested.data.variant.version!,
      packing: { ...packing, carton: { ...packing.carton, containsFactoryPacks: true } } })).rejects.toThrow();
    const unaffected = await catalog.updateVariant(actorId, existing.id, {
      expectedVersion: attested.data.variant.version!, title: 'Unrelated packing edit',
    });
    expect(unaffected.data.variant.packing?.measurementStatus).toBe('VERIFIED');
    // Simulate older stockUnit writer: no variant version increment, evidence still invalidates.
    const unitChanged = await prisma.productVariant.update({ where: { id: existing.id }, data: { inventoryUnit: 'MM' } });
    expect(unitChanged.version).toBe(unaffected.data.variant.version);
    expect(unitChanged.packingMeasuredAt).toBeNull();
    expect(unitChanged.logisticsMeasuredAt).toBeNull();
    expect(unitChanged.factoryPackUnits).toBe(2);
    await expect(catalog.updateVariant(actorId, existing.id, { expectedVersion: unitChanged.version, packing })).rejects.toThrow();
    const restored = await prisma.productVariant.update({ where: { id: existing.id }, data: { inventoryUnit: 'PIECE' } });
    expect(restored.packingMeasuredAt).toBeNull();
    await expect(prisma.productVariant.update({ where: { id: existing.id }, data: { packingMeasuredAt: new Date() } })).rejects.toThrow();
    const again = await catalog.updateVariant(actorId, existing.id, { expectedVersion: restored.version, weightGrams: 250,
      lengthMm: 250, widthMm: 80, heightMm: 40, shippingClass: 'LONG', verifyLogistics: true });
    const reattested = await catalog.updateVariant(actorId, existing.id, { expectedVersion: again.data.variant.version!, packing });
    expect(reattested.data.variant.packing?.measurementStatus).toBe('VERIFIED');
    const changed = await prisma.productVariant.update({ where: { id: existing.id }, data: { weightGrams: 251 } });
    expect(changed.packingMeasuredAt).toBeNull();
    expect(changed.factoryPackUnits).toBe(2);
    const detail = await catalog.getAdminProduct(existing.productId);
    expect(detail.data.product.variants[0]?.packing?.measurementStatus).toBe('UNVERIFIED');
  });

  it('keeps unknown purchase cost null while a valid sale-priced SKU can be published', async () => {
    const sku = `NO-COST-SKU-${runId}`;
    const created = await catalog.createProduct(actorId, key('create-no-cost-product'), {
      name: 'Product with unknown purchase cost',
      slug: `no-cost-${runId}`,
      variants: [{ sku, costPrice: null, salePrice: { amount: '125000', currency: 'IRR' } }],
    });
    const productId = created.data.product.id;
    expect(created.data.product.variants[0]?.costPrice).toBeNull();

    const persisted = await prisma.productVariant.findUniqueOrThrow({ where: { sku } });
    expect(persisted.costPrice).toBeNull();
    expect(persisted.salePrice).toBe(125000n);

    await prisma.productMedia.create({
      data: {
        productId, kind: 'IMAGE', state: 'READY', role: 'PRIMARY', position: 0,
        objectKey: `test/${runId}/${productId}/no-cost-primary.webp`, originalFilename: 'primary.webp',
        declaredMime: 'image/webp', declaredBytes: 100n, detectedMime: 'image/webp', bytes: 100n,
        width: 100, height: 100, checksumSha256: 'cd'.repeat(32), createdById: actorId,
        uploadExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await catalog.changeProductStatus(actorId, key('publish-no-cost-product'), productId, { action: 'publish' });
    const publicProduct = await catalog.getPublicProduct(`no-cost-${runId}`);
    expect(publicProduct.data.product.status).toBe('PUBLISHED');
    expect(publicProduct.data.product.variants[0]?.salePrice).toEqual({ amount: '125000', currency: 'IRR' });
    expect(publicProduct.data.product.variants[0]).not.toHaveProperty('costPrice');
  });

  it('does not expose a draft product through the public catalog', async () => {
    await expect(catalog.getPublicProduct(productSlug)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    const brands = await catalog.listBrands();
    expect(brands.data.items.find((brand) => brand.id === brandId)?.productCount).toBe(0);
    const categories = await catalog.listCategories();
    expect(categories.data.items.find((category) => category.id === categoryId)?.productCount).toBe(0);
  });

  it('publishes a product and surfaces it through the public catalog', async () => {
    const created = await catalog.createProduct(actorId, key('publish-product'), {
      name: 'Publishable Product',
      slug: `publishable-${runId}`,
      categoryId: childCategoryId, brandId,
      variants: [
        {
          sku: `PUB-SKU-${runId}`,
          costPrice: { amount: '50000', currency: 'IRR' },
          salePrice: { amount: '60000', currency: 'IRR' },
        },
      ],
    });
    const id = created.data.product.id;
    await prisma.productMedia.create({
      data: {
        productId: id, kind: 'IMAGE', state: 'READY', role: 'PRIMARY', position: 0,
        objectKey: `test/${runId}/${id}/primary.webp`, originalFilename: 'primary.webp',
        declaredMime: 'image/webp', declaredBytes: 100n, detectedMime: 'image/webp', bytes: 100n,
        width: 100, height: 100, checksumSha256: 'ab'.repeat(32), createdById: actorId,
        uploadExpiresAt: new Date(Date.now() + 60_000),
      },
    });

    const published = await catalog.changeProductStatus(actorId, key('publish-status'), id, {
      action: 'publish',
    });
    expect(published.data.product.status).toBe('PUBLISHED');

    const viaSlug = await catalog.getPublicProduct(`publishable-${runId}`);
    expect(viaSlug.data.product.status).toBe('PUBLISHED');
    expect(viaSlug.data.product.variants).toHaveLength(1);
    expect(viaSlug.data.product.variants[0]).toMatchObject({
      salePrice: { amount: '60000', currency: 'IRR' },
    });
    expect(viaSlug.data.product.variants[0]).not.toHaveProperty('costPrice');
    const bestsellerRead = await catalog.listPublicProducts({ categoryId, sortBy: 'popular', page: 1, perPage: 25 });
    expect(bestsellerRead.data.items.some(item => item.id === id)).toBe(true);
    const counts = await catalog.categoryFilters(categoryId, { minPrice: '60000', brandId: 'unrelated', page: 2 });
    expect(counts.data.brandCounts).toEqual([{ brandId, count: 1 }]);
    expect((await catalog.listPublicProducts({ categoryId, brandId, minPrice: '60000' })).data.meta.total).toBe(1);
    expect((await catalog.categoryFilters(categoryId, { minPrice: '60001' })).data.brandCounts).toEqual([]);
    expect((await catalog.categoryFilters(categoryId, { available: 'true' })).data.brandCounts).toEqual([]);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
    await prisma.productVariant.deleteMany({
      where: { productId: id },
    });
    await prisma.productMedia.deleteMany({ where: { productId: id } });
    await prisma.product.delete({ where: { id } });
  });

  it('rejects publishing a product that has no active SKU', async () => {
    const created = await catalog.createProduct(actorId, key('no-variant'), {
      name: 'No Variant Product',
      slug: `no-variant-${runId}`,
    });
    const id = created.data.product.id;

    await expect(
      catalog.changeProductStatus(actorId, key('invalid-status'), id, { action: 'publish' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
    await prisma.product.delete({ where: { id } });
  });

  it('rejects creating an already-published product that has no SKU', async () => {
    await expect(
      catalog.createProduct(actorId, key('invalid-published'), {
        name: 'Create Published Without SKU',
        slug: `create-published-no-sku-${runId}`,
        status: 'PUBLISHED',
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists products without sensitive pricing for non-staff queries', async () => {
    const list = await catalog.listPublicProducts({ status: 'PUBLISHED' });
    for (const item of list.data.items) {
      expect(item).not.toHaveProperty('variants');
      expect(item).not.toHaveProperty('description');
    }
  });

  it('updates a brand name, preserves its public URL, and records an audit event', async () => {
    const updated = await catalog.updateBrand(actorId, brandId, {
      name: `${brandName} Updated`,
    });
    expect(updated.data.brand.name).toBe(`${brandName} Updated`);
    expect(updated.data.brand.slug).toBe(brandSlug);
    await expect(catalog.updateBrand(actorId, brandId, { slug: `${brandSlug}-updated` })).rejects.toMatchObject({ response: { code: 'IMMUTABLE_PUBLIC_SLUG' } });

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'catalog.brand.updated', entityId: brandId },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toMatchObject({ actorId, entityType: 'Brand' });

    await prisma.brand.update({
      where: { id: brandId },
      data: { name: brandName },
    });
    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('preserves a persisted Persian brand URL during metadata editing and corrects only the product relationship', async () => {
    const legacy = await prisma.brand.create({ data: { name: 'برند آزمایشی', slug: `برند-${runId}` } });
    const warehouse = await prisma.warehouse.create({ data: { name: 'Brand correction test', code: `brand-${runId}` } });
    const location = await prisma.warehouseLocation.create({ data: { warehouseId: warehouse.id, code: 'test' } });
    const row = await prisma.product.create({ data: {
      name: 'Synthetic brand correction', slug: `brand-correction-${runId}`, status: 'ACTIVE', brandId: legacy.id, categoryId,
      variants: { create: { sku: `BRAND-SKU-${runId}`, skuKey: `BRAND-SKU-${runId}`.toUpperCase(), combinationSignature: 'empty', salePrice: 125000n, costPrice: 100000n, status: 'ACTIVE', isActive: true } },
    }, include: { variants: true } });
    const variant = row.variants[0];
    try {
      const seo = await catalog.updateBrand(actorId, legacy.id, { seoTitle: 'محصولات برند آزمایشی', seoOgTitle: 'محصولات برند آزمایشی' });
      expect(seo.data.brand).toMatchObject({ id: legacy.id, slug: legacy.slug, seoTitle: 'محصولات برند آزمایشی', seoOgTitle: 'محصولات برند آزمایشی' });
      expect((await catalog.listBrands()).data.items).toContainEqual(expect.objectContaining({ id: legacy.id, slug: legacy.slug, productCount: 1 }));
      await expect(catalog.updateBrand(actorId, legacy.id, { slug: 'new-url' })).rejects.toMatchObject({ response: { code: 'IMMUTABLE_PUBLIC_SLUG' } });

      const balance = await prisma.inventoryBalance.create({ data: { warehouseId: warehouse.id, locationId: location.id, variantId: variant.id, onHand: 23, reserved: 0, available: 23 } });
      const urls = await prisma.productUrlKey.findMany({ where: { productId: row.id }, orderBy: { key: 'asc' } });
      expect(urls.some(url => url.key === row.slug)).toBe(true);
      const initialPublic = await catalog.getPublicProduct(row.slug);
      expect(initialPublic.data.product).toMatchObject({ brand: { id: legacy.id, slug: legacy.slug }, variants: [{ id: variant.id, sku: variant.sku, salePrice: { amount: '125000' } }] });

      // A scheduled brand-specific promotion is still meaningful evidence.
      const promotion = await prisma.promotion.create({ data: { name: 'Synthetic brand campaign', kind: 'PERCENTAGE', mode: 'AUTOMATIC', percentBp: 100, isActive: true, startsAt: new Date(Date.now() + 60_000), targets: { create: { type: 'BRAND', targetId: legacy.id, exclude: true } } } });
      try {
        await expect(catalog.updateProductBrand(actorId, key('brand-promotion-block'), row.id, { brandId: null, expectedVersion: row.version })).rejects.toBeInstanceOf(UnprocessableEntityException);
        expect(await prisma.product.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ version: row.version, brandId: legacy.id });
      } finally {
        await prisma.promotion.delete({ where: { id: promotion.id } });
      }

      const clear = { brandId: null, expectedVersion: row.version };
      const cleared = await catalog.updateProductBrand(actorId, key('brand-clear'), row.id, clear);
      expect(cleared.data.product).toMatchObject({ id: row.id, slug: row.slug, brandId: null, brand: null, version: row.version + 1 });
      expect(await catalog.updateProductBrand(actorId, key('brand-clear'), row.id, clear)).toEqual(cleared);
      await expect(catalog.updateProductBrand(actorId, key('brand-clear'), row.id, { ...clear, brandId })).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
      await expect(catalog.updateProductBrand(actorId, key('brand-stale'), row.id, { ...clear, brandId })).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
      await expect(catalog.updateProductBrand(actorId, key('brand-missing'), row.id, { brandId: `missing-${runId}`, expectedVersion: row.version + 1 })).rejects.toMatchObject({ response: { code: 'INVALID_REFERENCE' } });
      const clearedPublic = await catalog.getPublicProduct(row.slug);
      expect(clearedPublic.data.product.brand).toBeNull();
      expect(createPublicCatalogEtag(clearedPublic)).not.toBe(createPublicCatalogEtag(initialPublic));
      expect((await catalog.listPublicProducts({ brandId: legacy.id })).data.items).not.toContainEqual(expect.objectContaining({ id: row.id }));

      const attached = await catalog.updateProductBrand(actorId, key('brand-attach'), row.id, { brandId, expectedVersion: row.version + 1 });
      expect(attached.data.product).toMatchObject({ id: row.id, slug: row.slug, brandId, brand: { id: brandId }, version: row.version + 2 });
      const same = await catalog.updateProductBrand(actorId, key('brand-same'), row.id, { brandId, expectedVersion: row.version + 2 });
      expect(same.data.product.version).toBe(row.version + 2);
      expect((await catalog.listPublicProducts({ brandId })).data.items).toContainEqual(expect.objectContaining({ id: row.id }));
      expect(await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).toEqual(variant);
      expect(await prisma.inventoryBalance.findUniqueOrThrow({ where: { id: balance.id } })).toEqual(balance);
      expect(await prisma.productUrlKey.findMany({ where: { productId: row.id }, orderBy: { key: 'asc' } })).toEqual(urls);
      expect(await prisma.auditLog.count({ where: { entityId: row.id, action: 'catalog.product.brand_updated' } })).toBe(2);
    } finally {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [row.id, legacy.id] } } });
      await prisma.warehouse.delete({ where: { id: warehouse.id } });
      await prisma.product.delete({ where: { id: row.id } });
      await prisma.brand.delete({ where: { id: legacy.id } });
    }
  });

  it('writes an audit row when creating a category', async () => {
    const extraSlug = `extra-category-${runId}`;
    const created = await catalog.createCategory(actorId, key('create-category'), {
      name: 'Extra Category',
      slug: extraSlug,
    });

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'catalog.category.created', entityId: created.data.category.id },
    });
    expect(audit).toMatchObject({ actorId, entityType: 'Category' });

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
    await prisma.category.delete({ where: { id: created.data.category.id } });
  });

  it('maps a missing brand id on update to NotFound instead of a 500', async () => {
    await expect(
      catalog.updateBrand(actorId, 'does-not-exist', { name: 'Ghost Brand' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('maps a missing category id on update to NotFound instead of a 500', async () => {
    await expect(
      catalog.updateCategory(actorId, 'does-not-exist', { name: 'Ghost Category' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('maps a duplicate brand slug on create to Conflict', async () => {
    await expect(
      catalog.createBrand(actorId, key('duplicate-brand'), { name: 'Duplicate Brand', slug: brandSlug }),
    ).rejects.toBeInstanceOf(ConflictException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('maps a duplicate category slug on create to Conflict', async () => {
    await expect(
      catalog.createCategory(actorId, key('duplicate-category'), { name: 'Duplicate Category', slug: categorySlug }),
    ).rejects.toBeInstanceOf(ConflictException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('maps a duplicate product slug on create to Conflict', async () => {
    await expect(
      catalog.createProduct(actorId, key('duplicate-product'), { name: 'Duplicate Product', slug: productSlug }),
    ).rejects.toBeInstanceOf(ConflictException);

    await prisma.auditLog.deleteMany({
      where: { requestId: { startsWith: requestIdPrefix } },
    });
  });

  it('maps a missing category parent to a stable invalid-reference error', async () => {
    await expect(
      catalog.createCategory(actorId, key('invalid-parent'), {
        name: 'Orphan Category',
        slug: `orphan-${runId}`,
        parentId: 'does-not-exist',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('keeps A-to-B-to-C, reversal and concurrent category URLs on one final slug', async () => {
    const slugs = ['a', 'b', 'c', 'd', 'e'].map(value => `history-${value}-${runId}`);
    const row = await prisma.category.create({ data: { name: 'Historical URL integration', slug: slugs[0]! } });
    try {
      await catalog.updateCategory(actorId, row.id, { slug: slugs[1] });
      await catalog.updateCategory(actorId, row.id, { slug: slugs[2] });
      for (const old of slugs.slice(0, 2)) expect((await catalog.resolveCategoryAlias(old!)).data.slug).toBe(slugs[2]);
      await catalog.updateCategory(actorId, row.id, { slug: slugs[0] });
      expect(await prisma.categorySlugAlias.findUnique({ where: { slug: slugs[0]! } })).toBeNull();
      for (const old of slugs.slice(1, 3)) expect((await catalog.resolveCategoryAlias(old!)).data.slug).toBe(slugs[0]);
      const competing = await prisma.category.create({ data: { name: 'Competing owner', slug: `history-owner-${runId}` } });
      try {
        await expect(catalog.registerCategoryHistoricalAlias(actorId, key('competing-alias'), competing.id, { slug: slugs[1]!, evidence: 'Verified isolated test history.' })).rejects.toBeInstanceOf(ConflictException);
      } finally { await prisma.category.delete({ where: { id: competing.id } }); }
      const results = await Promise.allSettled([slugs[3]!, slugs[4]!].map(slug => catalog.updateCategory(actorId, row.id, { slug })));
      expect(results.filter(result => result.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
      const final = (await prisma.category.findUniqueOrThrow({ where: { id: row.id } })).slug;
      for (const old of slugs.filter(slug => slug !== final)) {
        const alias = await prisma.categorySlugAlias.findUnique({ where: { slug: old } });
        if (alias) expect((await catalog.resolveCategoryAlias(old)).data.slug).toBe(final);
      }
    } finally {
      await prisma.categorySlugAlias.deleteMany({ where: { categoryId: row.id } });
      await prisma.auditLog.deleteMany({ where: { entityType: 'Category', entityId: row.id } });
      await prisma.category.delete({ where: { id: row.id } });
    }
  });
  it('serializes manual alias registration, rename and revocation and preserves the slug reservation', async () => {
    const manual = `manual-${runId}`;
    const current = `canonical-${runId}`;
    const successor = `successor-${runId}`;
    const row = await prisma.category.create({ data: { name: 'Manual alias integration', slug: current } });
    const input = { slug: manual, evidence: 'Verified isolated catalog history.' };
    const reason = { reason: 'The manual mapping was withdrawn.' };
    const register = (suffix: string) => catalog.registerCategoryHistoricalAlias(actorId, key(suffix), row.id, input);
    const revoke = (suffix: string) => catalog.revokeCategoryHistoricalAlias(actorId, key(suffix), row.id, manual, reason);
    try {
      const registered = await Promise.all([register('manual'), register('manual-race')]);
      expect(registered.filter(result => result.data.created)).toHaveLength(1);
      expect(await catalog.getCategoryHistoricalAlias(row.id, manual)).toMatchObject({ data: { status: 'active', evidence: input.evidence } });
      await expect(catalog.revokeCategoryHistoricalAlias(actorId, key('wrong-owner'), categoryId, manual, reason)).rejects.toBeInstanceOf(NotFoundException);
      await expect(catalog.updateCategory(actorId, row.id, { slug: manual })).rejects.toBeInstanceOf(ConflictException);

      const [revoked] = await Promise.all([revoke('revoke'), catalog.updateCategory(actorId, row.id, { slug: successor })]);
      expect(revoked.data.revoked).toBe(true);
      expect(await revoke('revoke')).toEqual(revoked);
      expect((await revoke('revoke-again')).data.revoked).toBe(false);
      expect(await register('manual')).toEqual(registered[0]);
      await expect(register('new-register')).rejects.toBeInstanceOf(ConflictException);
      await expect(catalog.createCategory(actorId, key('reserved-create'), { name: 'Reserved', slug: manual })).rejects.toBeInstanceOf(ConflictException);
      await expect(catalog.updateCategory(actorId, categoryId, { slug: manual })).rejects.toBeInstanceOf(ConflictException);
      await expect(catalog.resolveCategoryAlias(manual)).rejects.toBeInstanceOf(NotFoundException);
      expect(await catalog.getCategoryHistoricalAlias(row.id, manual)).toMatchObject({ data: { status: 'revoked', canonicalSlug: successor, revokeReason: reason.reason } });
      expect(await catalog.getCategoryHistoricalAlias(row.id, current)).toMatchObject({ data: { status: 'protected', evidence: null } });
      await expect(catalog.revokeCategoryHistoricalAlias(actorId, key('rename-revoke'), row.id, current, reason)).rejects.toBeInstanceOf(ConflictException);
      expect(await catalog.resolveCategoryAlias(current)).toEqual({ data: { slug: successor } });
      for (const action of ['registered', 'revoked']) {
        expect(await prisma.auditLog.count({ where: { entityId: row.id, action: `catalog.category.historical_alias_${action}` } })).toBe(1);
      }
    } finally {
      await prisma.categorySlugAlias.deleteMany({ where: { categoryId: row.id } });
      await prisma.categoryManualAlias.deleteMany({ where: { categoryId: row.id } });
      await prisma.auditLog.deleteMany({ where: { entityType: 'Category', entityId: row.id } });
      await prisma.category.delete({ where: { id: row.id } });
    }
  });

});
