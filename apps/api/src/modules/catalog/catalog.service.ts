import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ProductStatus, type Category } from '@prisma/client';
import { createHash } from 'node:crypto';
import type {
  AdminProductListResponse, AttributeDefinitionResponse, AttributeListResponse, AttributeOptionResponse, BrandListResponse, BrandResponse, CategoryAliasRegistrationResponse, CategoryAliasRevocationResponse, CategoryAliasStatusResponse, CategoryGuideOptionsResponse, CategoryGuideLink, CategoryGuideSelection, CategoryListResponse, CategoryResponse, CategoryTreeResponse,
  ProductDetailPublicResponse, ProductDetailResponse, ProductListResponse, ProductStatusResponse, ProductVariantResponse, PublicProductMediaImage, VariantGeneratePreviewResponse, VariantGenerateResponse, VariantPriceHistoryResponse, VariantPriceResponse,
} from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { ContentTooLargeError, rewriteDescriptionImages, sanitizeDescriptionFragment, type ResolvedContentImage } from '../content/content-sanitizer';
import { widestRenditionProjection } from '../media/media-url';
import { AuditLogService } from '../audit/audit-log.service';
import type { AdminProductListQueryDto, AttributeDefinitionCreateDto, AttributeDefinitionUpdateDto, AttributeOptionCreateDto, AttributeOptionUpdateDto, BrandCreateDto, BrandUpdateDto, CategoryAliasRevokeDto, CategoryCreateDto, CategoryGuideQueryDto, CategoryHistoricalAliasDto, CategoryUpdateDto, ProductAttributeConfigurationUpdateDto, ProductBrandUpdateDto, ProductCreateDto, ProductDescriptionDto, ProductListQueryDto, ProductSeoUpdateDto, ProductSlugUpdateDto, ProductStatusDto, ProductVariantAttributesUpdateDto, ProductVariantStatusDto, ProductVariantUpdateDto, SeoMetadataDto, VariantGenerateDto, VariantGeneratePreviewDto, VariantPriceUpdateDto } from './catalog.dto';
import { SearchEngine } from '../search/search-engine.service';
import { filteredCatalogSql } from './public-catalog-query';
import { publicBrandWhere, publicCategoryWhere, publicCatalogCategorySql, publicCatalogProductSql, publicProductWhere } from './public-catalog-policy';
import { publicProductStockStatus } from './public-product-stock';
import { CatalogIdempotencyService, lockCategorySlugs } from './catalog-idempotency.service';
import { EMPTY_AXIS_SIGNATURE, canonicalizeSku, combinationSignature, legacyCombinationSignature, pendingCombinationSignature } from './variant-identifiers';
import { logisticsUpdate, logisticsView, touchesLogistics } from './variant-logistics';
import { packingEvidenceUpdate, packingEvidenceView, type PackingRow } from './variant-packing-evidence';
import { isCanonicalSlug } from '../discovery/discovery.policy';
import { guideAudit, replaceCategoryGuides, livePosts, guideOptionSelect } from './category-guides';
import { missingVariantEvidence } from './catalog-logistics-completeness';

function duplicateProductSlug() {
  return new ConflictException({ code: 'DUPLICATE_SLUG', message: 'This product URL is already reserved.' });
}

const VARIANT_COMBINATION_LIMIT = 2_000;

const statusToDb = (status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | undefined): ProductStatus | undefined =>
  status === 'PUBLISHED' ? ProductStatus.ACTIVE : status;
const statusesToDb = (status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | undefined): ProductStatus[] =>
  status === 'DRAFT' ? [ProductStatus.DRAFT, ProductStatus.INACTIVE] : status === 'PUBLISHED' ? [ProductStatus.ACTIVE] : status === 'ARCHIVED' ? [ProductStatus.ARCHIVED] : [];
const statusToApi = (status: ProductStatus): 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' =>
  status === ProductStatus.ACTIVE ? 'PUBLISHED' : status === ProductStatus.ARCHIVED ? 'ARCHIVED' : 'DRAFT';
const PRODUCT_SORT_FIELDS = new Set(['name', 'createdAt', 'updatedAt', 'popular'] as const);
const ORDER_DIRECTIONS = new Set(['asc', 'desc'] as const);

type ImageFields = { imageAssetId?: string | null; imageAlt?: string | null; shopOrder?: number; shopFeatured?: boolean };
type SeoMetadataRow = { seoTitle: string | null; seoDescription: string | null; seoFocusKeyword: string | null; seoOgTitle: string | null; seoOgDescription: string | null };
type SeoEditorialRow = SeoMetadataRow & { seoIntro: string | null; seoBodyHtml?: string | null };
function seoInput(input: SeoMetadataDto) {
  const fields = ['seoTitle', 'seoDescription', 'seoFocusKeyword', 'seoOgTitle', 'seoOgDescription'] as const;
  return Object.fromEntries(fields.filter(key => input[key] !== undefined).map(key => [key, input[key]?.trim() || null])) as Partial<SeoMetadataRow>;
}
function seoMetadata(row: SeoMetadataRow) { return { seoTitle: row.seoTitle, seoDescription: row.seoDescription, seoFocusKeyword: row.seoFocusKeyword, seoOgTitle: row.seoOgTitle, seoOgDescription: row.seoOgDescription }; }
type CategoryTreeNode = ImageFields & SeoEditorialRow & { id: string; name: string; slug: string; parentId: string | null; children: CategoryTreeNode[]; createdAt: string; updatedAt: string };
type CategoryInput = ImageFields & SeoEditorialRow & { id: string; name: string; slug: string; parentId: string | null; createdAt: Date | string; updatedAt: Date | string; children?: CategoryInput[] };
type BrandRow = SeoMetadataRow & { id: string; name: string; slug: string; _count: { products: number } };
type CategoryRow = SeoEditorialRow & { id: string; name: string; slug: string; parentId: string | null; _count: { products: number } };
type VariantAttributeValueRow = { attributeId: string; optionId: string; attribute: { code: string; name: string }; option: { code: string; label: string } };
function publicPriceHistory() {
  return {
    where: { effectiveAt: { lte: new Date() } },
    orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    take: 2,
    select: { salePrice: true },
  } satisfies Prisma.VariantPriceRecordFindManyArgs;
}

function verifiedPreviousPrice(variant?: { salePrice: bigint; priceRecords?: { salePrice: bigint }[] }) {
  const [latest, before] = variant?.priceRecords ?? [];
  return variant && latest?.salePrice === variant.salePrice && before && before.salePrice > variant.salePrice
    ? { amount: before.salePrice.toString(), currency: 'IRR' as const }
    : null;
}

type VariantRow = PackingRow & { id: string; sku: string; barcode: string | null; title: string | null; costPrice: bigint | null; salePrice: bigint; priceRecords?: { salePrice: bigint }[]; weightGrams: number | null; lengthCm?: number | null; widthCm?: number | null; heightCm?: number | null; isActive: boolean; status?: string; version?: number; createdAt: Date; updatedAt: Date; attributeValues?: VariantAttributeValueRow[] };
type ProductAttributeRow = { attributeId: string; isVariantAxis: boolean; isRequired: boolean; attribute: { code: string; name: string } };
type PublicRenditionRow = { objectKey: string; format: string; width: number; height: number; purpose: string };
type PublicMediaRow = { id: string; kind: string; role: string; position: number; altText: string | null; caption: string | null; width: number | null; height: number | null; renditions: PublicRenditionRow[] };
type ProductDetailRow = SeoMetadataRow & { id: string; name: string; slug: string; description: string | null; status: ProductStatus; version: number; brandId: string | null; categoryId: string | null; createdAt: Date; updatedAt: Date; brand: BrandRow | null; category: CategoryRow | null; variants: VariantRow[]; attributes?: ProductAttributeRow[]; media?: PublicMediaRow[] };
type GenerationOption = { attributeId: string; attributeCode: string; attributeName: string; optionId: string; optionCode: string; optionLabel: string };
type GenerationCombination = { signature: string; values: GenerationOption[] };
type GenerationContext = { slug: string; status: ProductStatus; requiredAttributes: Array<{ attributeId: string; isRequired: boolean }>; axes: Array<{ id: string; code: string; name: string; options: GenerationOption[] }> };

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditLogService, private readonly idempotency: CatalogIdempotencyService, @Optional() private readonly config?: ConfigService<EnvironmentVariables, true>, @Optional() private readonly searchEngine?: SearchEngine) {}

  async listPublicProducts(query: Partial<ProductListQueryDto>): Promise<ProductListResponse> {
    if (query.search?.trim() && this.searchEngine) return this.searchPublicProducts(query);
    return this.listProducts(query, false);
  }

  async searchPublicProducts(query: Partial<ProductListQueryDto>) {
    if (!this.searchEngine) throw new BadRequestException('Search is unavailable.');
    const ranked = await this.searchEngine.search(query);
    const rows = ranked.ids.length ? await this.prisma.product.findMany({ where: { id: { in: ranked.ids }, status: 'ACTIVE', ...publicProductWhere }, include: this.publicListMediaInclude() }) : [];
    const byId = new Map(rows.map(row => [row.id, row]));
    return { data: {
      items: ranked.ids.flatMap(id => { const row = byId.get(id); return row ? [this.productListItem(row)] : []; }),
      meta: { page: ranked.page, perPage: ranked.perPage, total: ranked.total, pages: Math.ceil(ranked.total / ranked.perPage) },
      facets: { categories: ranked.categories, brands: ranked.brands }, correctedQuery: ranked.correctedQuery, degraded: ranked.degraded,
    } };
  }

  async listAdminProducts(query: Partial<AdminProductListQueryDto>): Promise<AdminProductListResponse> {
    return this.listProducts(query, true);
  }

  async getAdminProduct(id: string): Promise<ProductDetailResponse> {
    const product = await this.prisma.product.findUnique({ where: { id }, include: this.adminProductInclude() });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
    return { data: { product: this.productDetail(product) } };
  }

  async configureProductAttributes(actorId: string, id: string, input: ProductAttributeConfigurationUpdateDto): Promise<ProductDetailResponse> {
    const configurations = input.configurations.map(configuration => ({
      ...configuration,
      attributeCode: configuration.attributeCode.trim(),
      isRequired: configuration.isRequired ?? false,
    }));
    const codes = configurations.map(configuration => configuration.attributeCode);
    if (new Set(codes).size !== codes.length || configurations.some(configuration => configuration.isRequired && !configuration.isVariantAxis)) {
      throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'Product attribute configuration is invalid.' });
    }
    const result = await this.prisma.$transaction(async tx => {
      await this.lockProduct(tx, id);
      const current = await tx.product.findUnique({ where: { id }, include: this.adminProductInclude() });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
      if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const attributes = codes.length ? await tx.attributeDefinition.findMany({ where: { code: { in: codes }, status: 'ACTIVE' }, select: { id: true, code: true } }) : [];
      if (attributes.length !== codes.length) throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'One or more attributes are invalid for this product.' });
      const byCode = new Map(attributes.map(attribute => [attribute.code, attribute.id]));
      const currentAxes = new Set(current.attributes.filter(attribute => attribute.isVariantAxis).map(attribute => attribute.attributeId));
      const nextAxes = new Set(configurations.filter(configuration => configuration.isVariantAxis).map(configuration => byCode.get(configuration.attributeCode)!));
      for (const attributeId of currentAxes) {
        if (!nextAxes.has(attributeId)) {
          const activeVariantCount = await tx.productVariantAttributeValue.count({ where: { attributeId, variant: { productId: id } } });
          if (activeVariantCount > 0) {
            const attribute = attributes.find(item => item.id === attributeId) ?? current.attributes.find(item => item.attributeId === attributeId)?.attribute;
            throw new ConflictException({ code: 'AXIS_IN_USE', message: `The ${attribute?.code ?? 'attribute'} axis is used by existing variants.`, details: { productId: id, attributeCode: attribute?.code, activeVariantCount } });
          }
        }
      }
      for (const attributeId of nextAxes) {
        if (!currentAxes.has(attributeId) && await tx.productVariantAttributeValue.count({ where: { attributeId, variant: { productId: id } } }) > 0) {
          throw new ConflictException({ code: 'AXIS_IN_USE', message: 'An attribute with existing variant values cannot change into an axis.' });
        }
      }
      if (current.status === ProductStatus.ACTIVE) this.assertRequiredVariantValues(configurations.map(configuration => ({ attributeId: byCode.get(configuration.attributeCode)!, isRequired: configuration.isRequired })), current.variants);
      await tx.productAttributeConfiguration.deleteMany({ where: { productId: id } });
      if (configurations.length) {
        await tx.productAttributeConfiguration.createMany({ data: configurations.map(configuration => ({ productId: id, attributeId: byCode.get(configuration.attributeCode)!, isVariantAxis: configuration.isVariantAxis, isRequired: configuration.isRequired })) });
      }
      const changed = await tx.product.updateMany({ where: { id, version: input.expectedVersion }, data: { version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: this.adminProductInclude() });
      await this.audit.record({ actorId, action: 'catalog.product.attributes_configured', entityType: 'Product', entityId: id, requestId: getRequestId(), before: { version: current.version, attributeCount: current.attributes.length }, after: { version: updated.version, attributeCount: updated.attributes.length } }, tx);
      return updated;
    });
    return { data: { product: this.productDetail(result) } };
  }

  async previewVariantGeneration(id: string, input: VariantGeneratePreviewDto): Promise<VariantGeneratePreviewResponse> {
    const context = await this.loadGenerationContext(this.prisma, id);
    const combinations = this.buildCombinations(context, input.optionSelection);
    return { data: { combinations: combinations.map(combination => this.combinationPreview(combination)), total: combinations.length, limit: VARIANT_COMBINATION_LIMIT } };
  }

  async generateVariants(actorId: string, idempotencyKey: string, id: string, input: VariantGenerateDto): Promise<VariantGenerateResponse> {
    return this.idempotency.run({
      actorId, scope: `catalog.product.variants.generate:${id}`, key: idempotencyKey, payload: input,
      execute: async tx => {
        await this.lockProduct(tx, id);
        const context = await this.loadGenerationContext(tx, id);
        const combinations = this.buildCombinations(context, input.optionSelection);
        if (context.status === ProductStatus.ACTIVE) this.assertRequiredVariantValues(context.requiredAttributes, combinations.map(combination => ({ status: 'ACTIVE', attributeValues: combination.values })));
        const created = [];
        for (const combination of combinations) {
          const sku = this.generatedSku(context.slug, combination);
          try {
            const variant = await tx.productVariant.create({ data: { productId: id, sku, skuKey: canonicalizeSku(sku), combinationSignature: combination.signature, title: this.generatedTitle(input.titlePattern, combination), costPrice: input.costPrice ? BigInt(input.costPrice.amount) : null, salePrice: BigInt(input.salePrice.amount), isActive: true, status: 'ACTIVE', attributeValues: { create: combination.values.map(value => ({ attributeId: value.attributeId, optionId: value.optionId })) } }, include: { attributeValues: { include: { attribute: true, option: true } } } });
            created.push(variant);
          } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
              const target = Array.isArray(error.meta?.target) ? error.meta.target as string[] : [];
              const code = target.some(field => field === 'sku' || field === 'skuKey') ? 'DUPLICATE_SKU' : 'DUPLICATE_VARIANT_COMBINATION';
              throw new ConflictException({ code, message: code === 'DUPLICATE_SKU' ? 'A generated SKU already exists.' : 'A variant combination already exists.' });
            }
            throw error;
          }
        }
        await this.audit.record({ actorId, action: 'catalog.product.variants_generated', entityType: 'Product', entityId: id, requestId: getRequestId(), after: { count: created.length } }, tx);
        return { response: { data: { variants: created.map(variant => this.variantResponse(variant)) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  private async listProducts(query: Partial<AdminProductListQueryDto>, includeDrafts: boolean): Promise<AdminProductListResponse> {
    const page = Math.min(query.page || 1, 10_000);
    const perPage = Math.min(query.perPage || 25, 100);
    const status = includeDrafts ? statusesToDb(query.status) : [ProductStatus.ACTIVE];
    const categoryIds = query.categoryId && !includeDrafts ? await this.publicCategoryIds(query.categoryId) : null;
    const baseWhere: Prisma.ProductWhereInput = {
      ...(!includeDrafts ? publicProductWhere : {}),
      ...(status.length ? { status: { in: status } } : {}),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.categoryId ? { categoryId: categoryIds ? { in: categoryIds } : query.categoryId } : {}),
      ...(query.search ? { OR: [{ name: { contains: query.search, mode: 'insensitive' } }, { slug: { contains: query.search, mode: 'insensitive' } }] } : {}),
    };
    const filter = includeDrafts ? query.logisticsCompleteness : undefined;
    const matchingVariants = filter ? missingVariantEvidence(filter, this.prisma.productVariant.fields.logisticsMeasuredAt) : null;
    const where: Prisma.ProductWhereInput = { ...baseWhere, ...(matchingVariants ? { variants: { some: matchingVariants } } : {}) };
    if (!includeDrafts && (query.sortBy === 'price' || query.minPrice || query.maxPrice || query.available || query.discounted || query.ids || query.slugs || query.attributes)) return this.listFilteredProducts(query, categoryIds, page, perPage);
    const requestedSort = query.sortBy && PRODUCT_SORT_FIELDS.has(query.sortBy as 'createdAt') ? query.sortBy : 'createdAt';
    const sortBy = requestedSort === 'price' || (includeDrafts && requestedSort === 'popular') ? 'createdAt' : requestedSort;
    const sortDir = query.sortDir && ORDER_DIRECTIONS.has(query.sortDir) ? query.sortDir : 'desc';
    if (sortBy === 'popular' && !includeDrafts) {
      const [ids, total] = await Promise.all([
        this.popularProductIds({ categoryIds, brandId: query.brandId, search: query.search, page, perPage }),
        this.prisma.product.count({ where }),
      ]);
      const byId = new Map((ids.length ? await this.prisma.product.findMany({ where: { id: { in: ids } }, include: this.publicListMediaInclude() }) : []).map(row => [row.id, row]));
      const rows = ids.flatMap(id => { const row = byId.get(id); return row ? [row] : []; });
      return { data: { items: rows.map(row => this.productListItem(row)), meta: { page, perPage, total, pages: Math.ceil(total / perPage) } } };
    }
    const sortOrder: Prisma.ProductOrderByWithRelationInput = sortBy === 'name'
      ? { name: sortDir }
      : sortBy === 'updatedAt'
        ? { updatedAt: sortDir }
        : { createdAt: sortDir };
    const [rows, total, matchingVariantCount] = await Promise.all([
      this.prisma.product.findMany({ where, orderBy: [sortOrder, { id: 'asc' }], skip: (page - 1) * perPage, take: perPage, ...(includeDrafts ? {} : { include: this.publicListMediaInclude() }) }),
      this.prisma.product.count({ where }),
      matchingVariants ? this.prisma.productVariant.count({ where: { ...matchingVariants, product: { is: baseWhere } } }) : Promise.resolve(null),
    ]);
    return { data: { items: rows.map(row => this.productListItem(row)), meta: { page, perPage, total, pages: Math.ceil(total / perPage) },
      ...(filter && matchingVariantCount !== null ? { logisticsSummary: { filter, matchingVariantCount } } : {}) } };
  }

  private async listFilteredProducts(query: Partial<ProductListQueryDto>, categoryIds: string[] | null, page: number, perPage: number): Promise<ProductListResponse> {
    const filtered = filteredCatalogSql(query, categoryIds);
    const order = query.sortBy === 'price' ? Prisma.sql`price` : query.sortBy === 'name' ? Prisma.sql`name` : Prisma.sql`"createdAt"`;
    const direction = query.sortDir === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const [ids, counts] = await Promise.all([
      query.sortBy === 'popular' ? this.popularProductIds({ categoryIds, brandId: query.brandId, search: query.search, page, perPage, eligible: filtered }) : this.prisma.$queryRaw<{id: string}[]>(Prisma.sql`SELECT id FROM (${filtered}) matched ORDER BY ${order} ${direction} NULLS LAST, id ASC LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`).then(rows => rows.map(row => row.id)),
      this.prisma.$queryRaw<{total: bigint}[]>(Prisma.sql`SELECT COUNT(*) AS total FROM (${filtered}) matched`),
    ]);
    const byId = new Map((ids.length ? await this.prisma.product.findMany({ where: { id: { in: ids }, status: 'ACTIVE', ...publicProductWhere }, include: this.publicListMediaInclude() }) : []).map(row => [row.id, row]));
    const total = Number(counts[0]?.total ?? 0);
    return { data: { items: ids.flatMap(id => { const row = byId.get(id); return row ? [this.productListItem(row)] : []; }), meta: { page, perPage, total, pages: Math.ceil(total / perPage) } } };
  }

  private async popularProductIds(input: { categoryIds: string[] | null; brandId?: string; search?: string; page: number; perPage: number; eligible?: Prisma.Sql }): Promise<string[]> {
    if (input.categoryIds?.length === 0) return [];
    const conditions: Prisma.Sql[] = [Prisma.sql`p.status::text = 'ACTIVE'`, publicCatalogProductSql()];
    if (input.categoryIds) conditions.push(Prisma.sql`p."categoryId" IN (${Prisma.join(input.categoryIds)})`);
    if (input.brandId) conditions.push(Prisma.sql`p."brandId" = ${input.brandId}`);
    if (input.eligible) conditions.push(Prisma.sql`p.id IN (SELECT id FROM (${input.eligible}) eligible)`);
    const salesConditions: Prisma.Sql[] = [Prisma.sql`product.status::text = 'ACTIVE'`, publicCatalogProductSql('product')];
    if (input.categoryIds) salesConditions.push(Prisma.sql`product."categoryId" IN (${Prisma.join(input.categoryIds)})`);
    if (input.brandId) salesConditions.push(Prisma.sql`product."brandId" = ${input.brandId}`);
    if (input.search?.trim()) {
      const term = `%${input.search.trim()}%`;
      conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.slug ILIKE ${term})`);
      salesConditions.push(Prisma.sql`(product.name ILIKE ${term} OR product.slug ILIKE ${term})`);
    }
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      WITH gross_sales AS (
        SELECT variant."productId", SUM(item.quantity) AS units
        FROM "OrderItem" item
        JOIN "ProductVariant" variant ON variant.id = item."variantId"
        JOIN "Product" product ON product.id = variant."productId"
        JOIN "Order" sale ON sale.id = item."orderId"
        WHERE (sale.status::text = 'CREDIT_APPROVED' OR (sale.status::text = 'PAID' AND EXISTS (
          SELECT 1 FROM "Payment" payment WHERE payment."orderId" = sale.id AND payment.status::text IN ('PAID', 'PARTIALLY_REFUNDED')
        ))) AND ${Prisma.join(salesConditions, ' AND ')}
        GROUP BY variant."productId"
      ), returned_sales AS (
        SELECT variant."productId", SUM(returned.quantity) AS units
        FROM "CreditSaleReturnLine" returned
        JOIN "OrderItem" item ON item.id = returned."orderItemId"
        JOIN "ProductVariant" variant ON variant.id = item."variantId"
        JOIN "Product" product ON product.id = variant."productId"
        JOIN "Order" sale ON sale.id = item."orderId" AND sale.status::text = 'CREDIT_APPROVED'
        WHERE ${Prisma.join(salesConditions, ' AND ')}
        GROUP BY variant."productId"
      ), sold AS (
        SELECT gross_sales."productId", GREATEST(gross_sales.units - COALESCE(returned_sales.units, 0), 0) AS units
        FROM gross_sales LEFT JOIN returned_sales ON returned_sales."productId" = gross_sales."productId"
      )
      SELECT p.id
      FROM "Product" p
      LEFT JOIN sold ON sold."productId" = p.id
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY COALESCE(sold.units, 0) DESC, p."createdAt" DESC, p.id ASC
      LIMIT ${input.perPage} OFFSET ${(input.page - 1) * input.perPage}`);
    return rows.map(row => row.id);
  }

  private async publicCategoryIds(id: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE descendants AS (
        SELECT id FROM "Category" WHERE id = ${id}
        UNION
        SELECT category.id FROM "Category" category JOIN descendants parent ON category."parentId" = parent.id
      ) SELECT id FROM descendants`;
    return rows.map(row => row.id);
  }

  async getPublicProduct(idOrSlug: string): Promise<ProductDetailPublicResponse> {
    const product = await this.prisma.product.findFirst({ where: { status: ProductStatus.ACTIVE, ...publicProductWhere, urlKeys: { some: { key: idOrSlug } } }, include: this.publicProductInclude() });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
    return { data: { product: this.productDetailPublic(product) } };
  }

  async createProduct(actorId: string, idempotencyKey: string, input: ProductCreateDto): Promise<ProductDetailResponse> {
    if (input.status !== undefined && input.status !== 'DRAFT') {
      throw new ConflictException({
        code: 'CATALOG_STATUS_TRANSITION_REQUIRED',
        message: 'Products must be created as drafts. Use the authorized product lifecycle action to publish or archive.',
      });
    }
    const sanitized = input.description === undefined ? undefined : this.sanitizeDescription(input.description, { images: 'drop' });
    const normalized = { ...input, name: input.name.trim(), description: sanitized?.html ?? undefined };
    const metadata = seoInput(input);
    const idempotencyPayload = {
      name: normalized.name,
      slug: normalized.slug,
      description: normalized.description ?? null,
      ...metadata,
      brandId: normalized.brandId ?? null,
      categoryId: normalized.categoryId ?? null,
      status: normalized.status ?? 'DRAFT',
      variants: (normalized.variants ?? []).map(variant => ({
        sku: variant.sku,
        barcode: variant.barcode ?? null,
        title: variant.title ?? null,
        costPrice: variant.costPrice ?? null,
        salePrice: variant.salePrice,
        weightGrams: variant.weightGrams ?? null,
        isActive: variant.isActive ?? true,
      })),
    };
    return this.idempotency.run({
      actorId, scope: 'catalog.product.create', key: idempotencyKey, payload: idempotencyPayload,
      execute: async tx => {
        if (await tx.productUrlKey.findUnique({ where: { key: normalized.slug }, select: { key: true } })) throw duplicateProductSlug();
        const singleVariant = normalized.variants?.length === 1;
        const created = await this.mapPrismaError(tx.product.create({
          data: {
            name: normalized.name, slug: normalized.slug, description: normalized.description, brandId: normalized.brandId, categoryId: normalized.categoryId, ...metadata,
            status: statusToDb(normalized.status) ?? ProductStatus.DRAFT,
            variants: normalized.variants ? { create: normalized.variants.map(variant => ({ sku: variant.sku, barcode: variant.barcode, title: variant.title, costPrice: variant.costPrice ? BigInt(variant.costPrice.amount) : null, salePrice: BigInt(variant.salePrice.amount), weightGrams: variant.weightGrams, isActive: variant.isActive ?? true, skuKey: canonicalizeSku(variant.sku), combinationSignature: singleVariant ? EMPTY_AXIS_SIGNATURE : pendingCombinationSignature() })) } : undefined,
          }, include: this.productInclude(),
        }), 'Product');
        if (normalized.variants && normalized.variants.length > 1) {
          for (const variant of created.variants) {
            await tx.productVariant.update({ where: { id: variant.id }, data: { combinationSignature: legacyCombinationSignature(variant.id) } });
          }
        }
        await this.audit.record({ actorId, action: 'catalog.product.created', entityType: 'Product', entityId: created.id, requestId: getRequestId(), after: { productId: created.id, status: created.status, variantCount: created.variants.length } }, tx);
        return { response: { data: { product: this.productDetail(created) } }, resourceType: 'Product', resourceId: created.id };
      },
    });
  }

  async updateProductDescription(actorId: string, idempotencyKey: string, id: string, input: ProductDescriptionDto): Promise<ProductDetailResponse> {
    const target = input.description;
    if (target === undefined) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'description must be a string or null.' });
    return this.idempotency.run({
      actorId, scope: `catalog.product.description:${id}`, key: idempotencyKey, payload: { description: target, expectedVersion: input.expectedVersion },
      execute: async tx => {
        const current = await tx.product.findUnique({ where: { id }, include: this.adminProductInclude() });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        let stored: string | null = null;
        let mediaCount = 0;
        if (target !== null) {
          const sanitized = this.sanitizeDescription(target, { images: 'preserve' });
          if (sanitized.html !== null) {
            mediaCount = sanitized.imageIds.length;
            let images: ResolvedContentImage[] = [];
            if (mediaCount > 0) {
              const rows = await tx.productMedia.findMany({
                where: { id: { in: sanitized.imageIds }, productId: id, state: 'READY', kind: 'IMAGE', width: { not: null }, height: { not: null }, renditions: { some: {} } },
                include: { renditions: true },
              });
              const byId = new Map(rows.map(row => [row.id, row]));
              const invalidMediaIds = sanitized.imageIds.filter(mediaId => !byId.has(mediaId));
              if (invalidMediaIds.length > 0) throw new UnprocessableEntityException({ code: 'DESCRIPTION_MEDIA_INVALID', message: 'A description image references product media that is not a ready image of this product.', details: { mediaIds: invalidMediaIds } });
              images = rows.flatMap(row => {
                const projection = widestRenditionProjection(this.mediaOrigin(), row.renditions);
                if (projection === null) return [];
                return [{ id: row.id, url: projection.url, width: projection.width, height: projection.height, alt: row.altText ?? '' }];
              });
            }
            stored = rewriteDescriptionImages(sanitized.html, images);
          }
        }
        const changed = await tx.product.updateMany({ where: { id, version: input.expectedVersion }, data: { description: stored, version: { increment: 1 } } });
        if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: this.adminProductInclude() });
        await this.audit.record({ actorId, action: 'catalog.product.description_updated', entityType: 'Product', entityId: id, requestId: getRequestId(), before: { version: current.version }, after: { version: updated.version, length: stored?.length ?? 0, sha256: stored ? createHash('sha256').update(stored, 'utf8').digest('hex') : null, mediaCount } }, tx);
        return { response: { data: { product: this.productDetail(updated) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  async updateProductSlug(actorId: string, key: string, id: string, input: ProductSlugUpdateDto): Promise<ProductDetailResponse> {
    return this.idempotency.run({
      actorId, scope: `catalog.product.slug:${id}`, key, payload: input,
      execute: async tx => {
        const current = await tx.product.findUnique({ where: { id }, select: { slug: true, version: true } });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        if (current.slug !== input.slug) {
          const owner = await tx.productUrlKey.findUnique({ where: { key: input.slug }, select: { productId: true } });
          if (owner && owner.productId !== id) throw duplicateProductSlug();
          const changed = await this.mapPrismaError(tx.product.updateMany({
            where: { id, version: input.expectedVersion },
            data: { slug: input.slug, version: { increment: 1 } },
          }), 'Product');
          if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
          await this.audit.record({
            actorId, action: 'catalog.product.slug_updated', entityType: 'Product', entityId: id, requestId: getRequestId(),
            before: { slug: current.slug, version: current.version },
            after: { slug: input.slug, version: current.version + 1 },
          }, tx);
        }
        const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: this.adminProductInclude() });
        return { response: { data: { product: this.productDetail(updated) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  /** Change only the product's brand relationship, never recreate catalog rows. */
  async updateProductBrand(actorId: string, key: string, id: string, input: ProductBrandUpdateDto): Promise<ProductDetailResponse> {
    return this.idempotency.run({
      actorId, scope: `catalog.product.brand:${id}`, key, payload: input,
      execute: async tx => {
        await this.lockProduct(tx, id);
        // Do not accidentally publish an isolated payment or demo fixture.
        const current = await tx.product.findFirst({ where: { id, ...publicProductWhere }, select: { brandId: true, status: true, version: true } });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        if (current.status === ProductStatus.ARCHIVED) throw new UnprocessableEntityException({ code: 'UNPROCESSABLE', message: 'An archived product cannot change its brand.' });
        if (current.brandId !== input.brandId) {
          if (input.brandId !== null && !await tx.brand.findFirst({ where: { id: input.brandId, ...publicBrandWhere }, select: { id: true } })) {
            throw new UnprocessableEntityException({ code: 'INVALID_REFERENCE', message: 'Select an existing public brand.' });
          }
          // Brand includes/excludes affect pricing and free-shipping promotions.
          // A content correction must not silently change campaign eligibility.
          const affectedBrandIds = [current.brandId, input.brandId].filter((brandId): brandId is string => brandId !== null);
          const campaign = await tx.promotionTarget.findFirst({
            where: { type: 'BRAND', targetId: { in: affectedBrandIds }, promotion: { isActive: true, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] } },
            select: { id: true },
          });
          if (campaign) throw new UnprocessableEntityException({ code: 'UNPROCESSABLE', message: 'An active or scheduled brand-targeted promotion requires review before changing this association.' });
          const changed = await tx.product.updateMany({
            where: { id, version: input.expectedVersion },
            data: { brandId: input.brandId, version: { increment: 1 } },
          });
          if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
          await this.audit.record({
            actorId, action: 'catalog.product.brand_updated', entityType: 'Product', entityId: id, requestId: getRequestId(),
            before: { brandId: current.brandId, version: current.version },
            after: { brandId: input.brandId, version: current.version + 1 },
          }, tx);
        }
        const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: this.adminProductInclude() });
        return { response: { data: { product: this.productDetail(updated) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  async updateProductSeo(actorId: string, idempotencyKey: string, id: string, input: ProductSeoUpdateDto): Promise<ProductDetailResponse> {
    const metadata = seoInput(input);
    if (!Object.keys(metadata).length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'At least one SEO field is required.' });
    return this.idempotency.run({
      actorId, scope: `catalog.product.seo:${id}`, key: idempotencyKey, payload: { ...metadata, expectedVersion: input.expectedVersion },
      execute: async tx => {
        const current = await tx.product.findUnique({ where: { id }, select: { version: true } });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        const changed = await tx.product.updateMany({ where: { id, version: input.expectedVersion }, data: { ...metadata, version: { increment: 1 } } });
        if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
        const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: this.adminProductInclude() });
        await this.audit.record({ actorId, action: 'catalog.product.seo_updated', entityType: 'Product', entityId: id, requestId: getRequestId(), before: { version: current.version }, after: { version: updated.version, fields: Object.keys(metadata) } }, tx);
        return { response: { data: { product: this.productDetail(updated) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  async changeProductStatus(actorId: string, idempotencyKey: string, id: string, input: ProductStatusDto): Promise<ProductStatusResponse> {
    const next = input.action === 'publish' ? ProductStatus.ACTIVE : input.action === 'archive' ? ProductStatus.ARCHIVED : ProductStatus.INACTIVE;
    return this.idempotency.run({
      actorId, scope: `catalog.product.status:${id}`, key: idempotencyKey, payload: { action: input.action },
      execute: async tx => {
      await this.lockProduct(tx, id);
      const current = await tx.product.findUnique({ where: { id }, include: this.adminProductInclude() });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
       if (input.action === 'publish' && !current.variants.some(variant => variant.status === 'ACTIVE')) throw new UnprocessableEntityException({ code: 'UNPROCESSABLE', message: 'A product must have an active variant.' });
      if (input.action === 'publish') {
        this.assertRequiredVariantValues(current.attributes, current.variants);
        const primaryMediaCount = await tx.productMedia.count({
          where: { productId: id, kind: 'IMAGE', role: 'PRIMARY', state: 'READY' },
        });
        if (primaryMediaCount !== 1) {
          throw new UnprocessableEntityException({
            code: 'MEDIA_PRIMARY_REQUIRED',
            message: 'A product must have exactly one ready primary image before publication.',
          });
        }
      }
      const updated = await tx.product.update({ where: { id }, data: { status: next }, include: this.adminProductInclude() });
      await this.audit.record({ actorId, action: 'catalog.product.status_changed', entityType: 'Product', entityId: id, requestId: getRequestId(), before: { status: current.status }, after: { status: updated.status } }, tx);
      return { response: { data: { product: this.productDetail(updated) } }, resourceType: 'Product', resourceId: id };
      },
    });
  }

  async listAttributes(): Promise<AttributeListResponse> {
    const attributes = await this.prisma.attributeDefinition.findMany({ orderBy: { code: 'asc' }, include: { _count: { select: { options: true } } } });
    return { data: { items: attributes.map(attribute => this.attributeSummary(attribute)) } };
  }

  async getAttribute(id: string): Promise<AttributeDefinitionResponse> {
    const attribute = await this.prisma.attributeDefinition.findUnique({
      where: { id },
      include: { options: { orderBy: { code: 'asc' } }, _count: { select: { options: true } } },
    });
    if (!attribute) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attribute not found.' });
    return { data: { attribute: this.attributeDetail(attribute) } };
  }

  async createAttribute(actorId: string, idempotencyKey: string, input: AttributeDefinitionCreateDto): Promise<AttributeDefinitionResponse> {
    const normalized = { ...input, code: input.code.trim(), name: input.name.trim(), description: input.description?.trim() };
    return this.idempotency.run({
      actorId, scope: 'catalog.attribute.create', key: idempotencyKey, payload: normalized,
      execute: async tx => {
        const created = await this.mapPrismaError(tx.attributeDefinition.create({
          data: {
            code: normalized.code, name: normalized.name, description: normalized.description,
            status: normalized.status ?? 'ACTIVE',
            options: normalized.options ? { create: normalized.options.map(option => ({ code: option.code.trim(), label: option.label.trim(), status: option.status ?? 'ACTIVE' })) } : undefined,
          }, include: { options: { orderBy: { code: 'asc' } }, _count: { select: { options: true } } },
        }), 'Attribute');
        await this.audit.record({ actorId, action: 'catalog.attribute.created', entityType: 'AttributeDefinition', entityId: created.id, requestId: getRequestId(), after: { code: created.code, optionCount: created.options.length } }, tx);
        return { response: { data: { attribute: this.attributeDetail(created) } }, resourceType: 'AttributeDefinition', resourceId: created.id };
      },
    });
  }

  async updateAttribute(actorId: string, id: string, input: AttributeDefinitionUpdateDto): Promise<AttributeDefinitionResponse> {
    const result = await this.prisma.$transaction(async tx => {
      const current = await tx.attributeDefinition.findUnique({ where: { id }, include: { options: { orderBy: { code: 'asc' } }, _count: { select: { options: true } } } });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attribute not found.' });
      if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const changed = await tx.attributeDefinition.updateMany({ where: { id, version: input.expectedVersion }, data: { ...(input.name !== undefined ? { name: input.name.trim() } : {}), ...(input.description !== undefined ? { description: input.description?.trim() ?? null } : {}), ...(input.status !== undefined ? { status: input.status } : {}), version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const updated = await tx.attributeDefinition.findUniqueOrThrow({ where: { id }, include: { options: { orderBy: { code: 'asc' } }, _count: { select: { options: true } } } });
      await this.audit.record({ actorId, action: 'catalog.attribute.updated', entityType: 'AttributeDefinition', entityId: id, requestId: getRequestId(), before: { version: current.version }, after: { version: updated.version } }, tx);
      return updated;
    });
    return { data: { attribute: this.attributeDetail(result) } };
  }

  async createAttributeOption(actorId: string, idempotencyKey: string, attributeId: string, input: AttributeOptionCreateDto): Promise<AttributeOptionResponse> {
    const normalized = { ...input, code: input.code.trim(), label: input.label.trim() };
    return this.idempotency.run({
      actorId, scope: `catalog.attribute.option.create:${attributeId}`, key: idempotencyKey, payload: normalized,
      execute: async tx => {
        const attribute = await tx.attributeDefinition.findUnique({ where: { id: attributeId }, select: { id: true } });
        if (!attribute) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attribute not found.' });
        const created = await this.mapPrismaError(tx.attributeOption.create({ data: { attributeId, code: normalized.code, label: normalized.label, status: normalized.status ?? 'ACTIVE' } }), 'Option');
        await this.audit.record({ actorId, action: 'catalog.attribute.option.created', entityType: 'AttributeOption', entityId: created.id, requestId: getRequestId(), after: { attributeId, code: created.code } }, tx);
        return { response: { data: { option: this.optionSummary(created) } }, resourceType: 'AttributeOption', resourceId: created.id };
      },
    });
  }

  async updateAttributeOption(actorId: string, attributeId: string, optionId: string, input: AttributeOptionUpdateDto): Promise<AttributeOptionResponse> {
    const result = await this.prisma.$transaction(async tx => {
      const current = await tx.attributeOption.findFirst({ where: { id: optionId, attributeId } });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attribute option not found.' });
      if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const changed = await tx.attributeOption.updateMany({ where: { id: optionId, version: input.expectedVersion }, data: { ...(input.label !== undefined ? { label: input.label.trim() } : {}), ...(input.status !== undefined ? { status: input.status } : {}), version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const updated = await tx.attributeOption.findUniqueOrThrow({ where: { id: optionId } });
      await this.audit.record({ actorId, action: 'catalog.attribute.option.updated', entityType: 'AttributeOption', entityId: optionId, requestId: getRequestId(), before: { version: current.version }, after: { version: updated.version } }, tx);
      return updated;
    });
    return { data: { option: this.optionSummary(result) } };
  }

  async updateVariant(actorId: string, id: string, input: ProductVariantUpdateDto): Promise<ProductVariantResponse> {
    if (input.sku !== undefined) throw new ConflictException({ code: 'SKU_CHANGE_NOT_ALLOWED', message: 'SKU cannot be changed through an ordinary variant update.' });
    const result = await this.prisma.$transaction(async tx => {
      const current = await tx.productVariant.findUnique({ where: { id } });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
      if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const now = new Date();
      const measurement = logisticsUpdate(input, now, current);
      const packing = packingEvidenceUpdate(input.packing, current, now, touchesLogistics(input));
      const changed = await tx.productVariant.updateMany({ where: { id, version: input.expectedVersion }, data: { ...(input.barcode !== undefined ? { barcode: input.barcode?.trim() || null } : {}), ...(input.title !== undefined ? { title: input.title?.trim() || null } : {}), ...(input.weightGrams !== undefined ? { weightGrams: input.weightGrams } : {}), ...(input.lengthCm !== undefined ? { lengthCm: input.lengthCm } : {}), ...(input.widthCm !== undefined ? { widthCm: input.widthCm } : {}), ...(input.heightCm !== undefined ? { heightCm: input.heightCm } : {}), ...measurement, ...packing, version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const updated = await tx.productVariant.findUniqueOrThrow({ where: { id } });
      await this.audit.record({ actorId, action: 'catalog.variant.updated', entityType: 'ProductVariant', entityId: id, requestId: getRequestId(), before: { version: current.version, ...(touchesLogistics(input) ? { weightGrams: current.weightGrams, logistics: logisticsView(current) } : {}), ...(input.packing !== undefined || touchesLogistics(input) ? { packing: packingEvidenceView(current) } : {}) }, after: { version: updated.version, ...(touchesLogistics(input) ? { weightGrams: updated.weightGrams, logistics: logisticsView(updated) } : {}), ...(input.packing !== undefined || touchesLogistics(input) ? { packing: packingEvidenceView(updated) } : {}) } }, tx);
      return updated;
    });
    return { data: { variant: this.variantResponse(result) } };
  }

  private async lockProduct(tx: Prisma.TransactionClient, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${id} FOR UPDATE`;
  }

  private assertRequiredVariantValues(attributes: readonly { attributeId: string; isRequired: boolean }[] | undefined, variants: readonly { status?: string; attributeValues?: readonly { attributeId: string }[] }[]): void {
    const required = (attributes ?? []).filter(attribute => attribute.isRequired);
    if (variants.some(variant => variant.status === 'ACTIVE' && required.some(attribute => !variant.attributeValues?.some(value => value.attributeId === attribute.attributeId)))) {
      throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'Every active variant must have a value for each required product attribute.' });
    }
  }

  async updateVariantAttributes(actorId: string, key: string, id: string, input: ProductVariantAttributesUpdateDto): Promise<ProductVariantResponse> {
    return this.idempotency.run({
      actorId, scope: `catalog.variant.attributes:${id}`, key, payload: input,
      execute: async tx => {
        const reference = await tx.productVariant.findUnique({ where: { id }, select: { productId: true } });
        if (!reference) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
        // All configuration, generation and publication commands share this lock.
        await this.lockProduct(tx, reference.productId);
        const current = await tx.productVariant.findUniqueOrThrow({ where: { id } });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
        const configurations = await tx.productAttributeConfiguration.findMany({
          where: { productId: current.productId },
          include: { attribute: { include: { options: true } } },
        });
        const codes = input.values.map(value => value.attributeCode);
        if (new Set(codes).size !== codes.length) throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'An attribute may only have one value per variant.' });
        const values = input.values.map(value => {
          const configuration = configurations.find(item => item.attribute.code === value.attributeCode && item.attribute.status === 'ACTIVE');
          const option = configuration?.attribute.options.find(item => item.code === value.optionCode && item.status === 'ACTIVE');
          if (!configuration || !option) throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'Select an active option belonging to a configured product attribute.' });
          return { attributeId: configuration.attributeId, optionId: option.id };
        });
        if (configurations.some(configuration => configuration.isRequired && !values.some(value => value.attributeId === configuration.attributeId))) {
          throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'All required product attributes need a value.' });
        }
        const axes = configurations.filter(configuration => configuration.isVariantAxis);
        const signature = axes.length ? combinationSignature(values.filter(value => axes.some(axis => axis.attributeId === value.attributeId))) : current.combinationSignature;
        try {
          const changed = await tx.productVariant.updateMany({ where: { id, version: input.expectedVersion }, data: { combinationSignature: signature, version: { increment: 1 } } });
          if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
          await tx.productVariantAttributeValue.deleteMany({ where: { variantId: id } });
          if (values.length) await tx.productVariantAttributeValue.createMany({ data: values.map(value => ({ variantId: id, ...value })) });
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'DUPLICATE_VARIANT_COMBINATION', message: 'Another variant already uses this combination.' });
          throw error;
        }
        const updated = await tx.productVariant.findUniqueOrThrow({ where: { id }, include: { attributeValues: { include: { attribute: true, option: true } } } });
        await this.audit.record({ actorId, action: 'catalog.variant.attributes_updated', entityType: 'ProductVariant', entityId: id, requestId: getRequestId(), before: { version: current.version }, after: { version: updated.version, attributeCount: values.length } }, tx);
        return { response: { data: { variant: { ...this.variantResponse(updated), attributeValues: this.variantAttributeValues(updated, configurations) } } }, resourceType: 'ProductVariant', resourceId: id };
      },
    });
  }

  async updateVariantStatus(actorId: string, idempotencyKey: string, id: string, input: ProductVariantStatusDto): Promise<ProductVariantResponse> {
    return this.idempotency.run({
      actorId, scope: `catalog.variant.status:${id}`, key: idempotencyKey, payload: input,
      execute: async tx => {
        const reference = await tx.productVariant.findUnique({ where: { id }, select: { productId: true } });
        if (!reference) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
        await this.lockProduct(tx, reference.productId);
        const current = await tx.productVariant.findUnique({ where: { id }, include: { attributeValues: true } });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
        if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        if (input.status === 'ACTIVE') {
          const product = await tx.product.findUniqueOrThrow({ where: { id: current.productId }, include: { attributes: true } });
          if (product.status === ProductStatus.ACTIVE) this.assertRequiredVariantValues(product.attributes, [{ ...current, status: 'ACTIVE' }]);
        }
        const changed = await tx.productVariant.updateMany({ where: { id, version: input.expectedVersion }, data: { status: input.status, isActive: input.status === 'ACTIVE', version: { increment: 1 } } });
        if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
        const updated = await tx.productVariant.findUniqueOrThrow({ where: { id } });
        await this.audit.record({ actorId, action: 'catalog.variant.status_changed', entityType: 'ProductVariant', entityId: id, requestId: getRequestId(), before: { status: current.status, version: current.version }, after: { status: updated.status, version: updated.version } }, tx);
        return { response: { data: { variant: this.variantResponse(updated) } }, resourceType: 'ProductVariant', resourceId: id };
      },
    });
  }

  async updateVariantPrice(actorId: string, id: string, input: VariantPriceUpdateDto): Promise<VariantPriceResponse> {
    const result = await this.prisma.$transaction(async tx => {
      const current = await tx.productVariant.findUnique({ where: { id } });
      if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
      if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const changed = await tx.productVariant.updateMany({ where: { id, version: input.expectedVersion }, data: { ...(input.costPrice === undefined ? {} : { costPrice: input.costPrice === null ? null : BigInt(input.costPrice.amount) }), salePrice: BigInt(input.salePrice.amount), version: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict', details: { expected: input.expectedVersion, actual: current.version } });
      const updated = await tx.productVariant.findUniqueOrThrow({ where: { id } });
      const record = await tx.variantPriceRecord.create({ data: { variantId: id, costPrice: updated.costPrice, salePrice: updated.salePrice, effectiveAt: input.effectiveAt ? new Date(input.effectiveAt) : new Date(), source: 'ADMIN', actorUserId: actorId, reason: input.reason?.trim() || null, requestId: getRequestId() } });
      await this.audit.record({ actorId, action: 'catalog.variant.price_changed', entityType: 'ProductVariant', entityId: id, requestId: getRequestId(), before: { version: current.version, costPrice: current.costPrice?.toString() ?? null, salePrice: current.salePrice.toString() }, after: { version: updated.version, costPrice: updated.costPrice?.toString() ?? null, salePrice: updated.salePrice.toString(), priceRecordId: record.id } }, tx);
      return { updated, record };
    });
    return { data: { variant: this.variantResponse(result.updated), record: this.priceRecordResponse(result.record) } };
  }

  async variantPriceHistory(id: string): Promise<VariantPriceHistoryResponse> {
    const variant = await this.prisma.productVariant.findUnique({ where: { id }, select: { id: true } });
    if (!variant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Variant not found.' });
    const items = await this.prisma.variantPriceRecord.findMany({ where: { variantId: id }, orderBy: { effectiveAt: 'desc' }, take: 100 });
    return { data: { items: items.map(record => this.priceRecordResponse(record)), meta: { page: 1, perPage: 100, total: items.length, pages: items.length ? 1 : 0 } } };
  }

  async createBrand(actorId: string, idempotencyKey: string, input: BrandCreateDto): Promise<BrandResponse> {
    const normalized = { ...input, name: input.name.trim() };
    const metadata = seoInput(input);
    const intro = input.seoIntro === undefined ? {} : { seoIntro: input.seoIntro?.trim() || null };
    return this.idempotency.run({
      actorId, scope: 'catalog.brand.create', key: idempotencyKey, payload: normalized,
      execute: async tx => {
      const created = await this.mapPrismaError(tx.brand.create({ data: { name: normalized.name, slug: normalized.slug, ...await this.imageInput(tx, input), ...metadata, ...intro }, include: { _count: { select: { products: true } } } }), 'Brand');
      await this.audit.record({ actorId, action: 'catalog.brand.created', entityType: 'Brand', entityId: created.id, requestId: getRequestId(), after: { name: created.name, slug: created.slug, ...this.imageMetadata(created) } }, tx);
      return { response: { data: { brand: { id: created.id, name: created.name, slug: created.slug, productCount: created._count.products, ...this.imageMetadata(created), ...seoMetadata(created), seoIntro: created.seoIntro } } }, resourceType: 'Brand', resourceId: created.id };
      },
    });
  }

  async updateBrand(actorId: string, id: string, input: BrandUpdateDto): Promise<BrandResponse> {
    const brand = await this.mapPrismaError(this.prisma.$transaction(async tx => {
      // Brand has no historical alias table. Freeze its public URL rather than
      // silently breaking links when a staff member edits its display name.
      if (input.slug) {
        const current = await tx.brand.findUnique({ where: { id }, select: { slug: true } });
        if (!current) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Brand not found.' });
        if (input.slug !== current.slug) throw new ConflictException({ code: 'IMMUTABLE_PUBLIC_SLUG', message: 'A brand URL cannot be changed after creation.' });
      }
      const updated = await tx.brand.update({ where: { id }, data: { ...(input.name ? { name: input.name.trim() } : {}), ...(input.slug ? { slug: input.slug } : {}), ...await this.imageInput(tx, input), ...seoInput(input), ...(input.seoIntro === undefined ? {} : { seoIntro: input.seoIntro?.trim() || null }) }, include: { _count: { select: { products: true } } } });
      await this.audit.record({ actorId, action: 'catalog.brand.updated', entityType: 'Brand', entityId: id, requestId: getRequestId(), after: { name: updated.name, slug: updated.slug, ...this.imageMetadata(updated) } }, tx);
      return updated;
    }), 'Brand');
    return { data: { brand: { id: brand.id, name: brand.name, slug: brand.slug, productCount: brand._count.products, ...this.imageMetadata(brand), ...seoMetadata(brand), seoIntro: brand.seoIntro } } };
  }

  async listBrands(includeDemo = false): Promise<BrandListResponse> {
    const brands = await this.prisma.brand.findMany({ where: includeDemo ? {} : publicBrandWhere, orderBy: { name: 'asc' }, include: { imageAsset: { include: { renditions: true } }, _count: { select: { products: { where: { status: ProductStatus.ACTIVE, ...(includeDemo ? {} : publicProductWhere) } } } } } });
    return { data: { items: brands.map(brand => ({ id: brand.id, name: brand.name, slug: brand.slug, productCount: brand._count.products, ...this.imageMetadata(brand), ...seoMetadata(brand), seoIntro: brand.seoIntro, image: this.imageProjection(brand.imageAsset) })) } };
  }

  async createCategory(actorId: string, idempotencyKey: string, input: CategoryCreateDto): Promise<CategoryResponse> {
    const normalized = { ...input, name: input.name.trim() };
    const editorial = this.categorySeoInput(input);
    return this.idempotency.run({
      actorId, scope: 'catalog.category.create', key: idempotencyKey, payload: normalized, categorySlugMutation: true,
      execute: async tx => {
      await this.assertManualAliasNotReserved(tx, normalized.slug);
      if (await tx.categorySlugAlias.findUnique({ where: { slug: normalized.slug }, select: { slug: true } })) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A historical category URL already owns this slug.' });
      const created = await this.mapPrismaError(tx.category.create({ data: { name: normalized.name, slug: normalized.slug, parentId: normalized.parentId, ...await this.imageInput(tx, input), ...editorial }, include: this.categoryInclude() }), 'Category');
      await replaceCategoryGuides(tx, created.id, input.guides);
      await this.audit.record({ actorId, action: 'catalog.category.created', entityType: 'Category', entityId: created.id, requestId: getRequestId(), after: { name: created.name, slug: created.slug, ...this.imageMetadata(created), ...guideAudit(input.guides) } }, tx);
      return { response: { data: { category: this.categoryNode(created) } }, resourceType: 'Category', resourceId: created.id };
      },
    });
  }

  async updateCategory(actorId: string, id: string, input: CategoryUpdateDto): Promise<CategoryResponse> {
    const category = await this.mapPrismaError(this.prisma.$transaction(async tx => {
      if (input.slug) await this.transferCategoryAliasOnRename(tx, id, input.slug);
      // Serialize graph mutations so concurrent A→B and B→A cannot both pass cycle checks.
      if (input.parentId !== undefined) await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(390388)`;
      if (input.parentId !== undefined && input.parentId !== null) {
        await this.assertCategoryParentDoesNotCreateCycle(tx, id, input.parentId);
      }
      // A guide-only PATCH must also take the row lock before replacing the ordered set.
      const updated = await tx.category.update({
        where: { id },
        data: {
          ...(input.guides ? { updatedAt: new Date() } : {}),
          ...(input.name ? { name: input.name.trim() } : {}),
          ...(input.slug ? { slug: input.slug } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          ...await this.imageInput(tx, input),
          ...this.categorySeoInput(input),
        },
        include: this.categoryInclude(),
      });
      await replaceCategoryGuides(tx, id, input.guides);
      await this.audit.record({ actorId, action: 'catalog.category.updated', entityType: 'Category', entityId: id, requestId: getRequestId(), after: { name: updated.name, slug: updated.slug, ...this.imageMetadata(updated), ...guideAudit(input.guides) } }, tx);
      return updated;
    }), 'Category');
    return { data: { category: this.categoryNode(category) } };
  }

  private async transferCategoryAliasOnRename(tx: Prisma.TransactionClient, categoryId: string, nextSlug: string): Promise<void> {
    await lockCategorySlugs(tx);
    const previous = await tx.category.findUniqueOrThrow({ where: { id: categoryId }, select: { slug: true } });
    if (previous.slug === nextSlug) return;
    await this.assertManualAliasNotReserved(tx, nextSlug);

    const owner = await tx.categorySlugAlias.findUnique({ where: { slug: nextSlug }, select: { categoryId: true } });
    if (owner && owner.categoryId !== categoryId) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A historical category URL already owns this slug.' });
    if (owner) await tx.categorySlugAlias.delete({ where: { slug: nextSlug } });

    const previousOwner = await tx.categorySlugAlias.findUnique({ where: { slug: previous.slug }, select: { categoryId: true } });
    if (previousOwner && previousOwner.categoryId !== categoryId) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A historical category URL already owns this slug.' });
    await tx.categorySlugAlias.upsert({ where: { slug: previous.slug }, create: { slug: previous.slug, categoryId }, update: { categoryId } });
  }

  private async assertManualAliasNotReserved(tx: Prisma.TransactionClient, slug: string): Promise<void> {
    if (await tx.categoryManualAlias.findUnique({ where: { slug }, select: { slug: true } })) {
      throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A manual category alias reserves this slug.' });
    }
  }

  async registerCategoryHistoricalAlias(actorId: string, key: string, categoryId: string, input: CategoryHistoricalAliasDto): Promise<CategoryAliasRegistrationResponse> {
    if (!isCanonicalSlug(input.slug) || input.evidence.trim().length < 12) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A safe historical slug and documented mapping evidence are required.' });
    return this.idempotency.run({
      actorId, scope: 'catalog.category.historical_alias', key, payload: { categoryId, ...input }, categorySlugMutation: true,
      execute: async tx => {
        const manual = await tx.categoryManualAlias.findUnique({ where: { slug: input.slug } });
        if (manual && (manual.revokedAt || manual.categoryId !== categoryId)) {
          throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A manual category alias reserves this slug.' });
        }
        const category = await tx.category.findFirst({ where: { id: categoryId, ...publicCategoryWhere }, select: { id: true, slug: true } });
        if (!category) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Public category not found.' });
        if (input.slug === category.slug) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'The current category slug cannot be its historical alias.' });
        const activeOwner = await tx.category.findUnique({ where: { slug: input.slug }, select: { id: true } });
        const idOwner = await tx.category.findUnique({ where: { id: input.slug }, select: { id: true } });
        if (activeOwner || idOwner) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A current category owns this slug.' });
        const alias = await tx.categorySlugAlias.findUnique({ where: { slug: input.slug }, select: { categoryId: true } });
        if (alias && alias.categoryId !== categoryId) throw new ConflictException({ code: 'DUPLICATE_SLUG', message: 'A different category owns this historical URL.' });
        if (!alias) {
          if (manual) throw new ConflictException({ code: 'CONFLICT', message: 'Manual alias state is inconsistent.' });
          await tx.categoryManualAlias.create({ data: { slug: input.slug, categoryId, evidence: input.evidence.trim() } });
          await tx.categorySlugAlias.create({ data: { slug: input.slug, categoryId } });
          await this.audit.record({ actorId, action: 'catalog.category.historical_alias_registered', entityType: 'Category', entityId: categoryId, requestId: getRequestId(), after: { slug: input.slug, canonicalSlug: category.slug, evidence: input.evidence.trim() } }, tx);
        }
        return { response: { data: { slug: input.slug, canonicalSlug: category.slug, created: !alias } }, resourceType: 'Category', resourceId: categoryId };
      },
    });
  }

  async getCategoryHistoricalAlias(categoryId: string, slug: string): Promise<CategoryAliasStatusResponse> {
    this.assertHistoricalAliasSlug(slug);
    const category = await this.prisma.$transaction(tx => tx.category.findUnique({
      where: { id: categoryId },
      select: {
        slug: true,
        manualAliases: { where: { slug } },
        slugAliases: { where: { slug }, select: { slug: true } },
      },
    }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const manual = category?.manualAliases[0];
    const alias = category?.slugAliases[0];
    if (!category || (!manual && !alias)) throw this.historicalAliasNotFound();
    if (manual && Boolean(manual.revokedAt) === Boolean(alias)) {
      throw new ConflictException({ code: 'CONFLICT', message: 'Manual alias state is inconsistent.' });
    }
    return { data: {
      slug, categoryId, canonicalSlug: category.slug,
      status: manual ? (manual.revokedAt ? 'revoked' : 'active') : 'protected',
      evidence: manual?.evidence ?? null,
      revokedAt: manual?.revokedAt?.toISOString() ?? null,
      revokeReason: manual?.revokeReason ?? null,
    } };
  }

  async revokeCategoryHistoricalAlias(actorId: string, key: string, categoryId: string, slug: string, input: CategoryAliasRevokeDto): Promise<CategoryAliasRevocationResponse> {
    this.assertHistoricalAliasSlug(slug);
    const reason = input.reason.trim();
    if (reason.length < 12) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A documented revocation reason is required.' });
    return this.idempotency.run({
      actorId, scope: 'catalog.category.historical_alias.revoke', key,
      payload: { categoryId, slug, reason }, categorySlugMutation: true,
      execute: async tx => {
        const alias = await tx.categorySlugAlias.findUnique({ where: { slug }, select: { categoryId: true } });
        const manual = await tx.categoryManualAlias.findUnique({ where: { slug } });
        if ((manual?.categoryId ?? alias?.categoryId) !== categoryId) throw this.historicalAliasNotFound();
        if (!manual) throw new ConflictException({ code: 'CONFLICT', message: 'Aliases without verified manual provenance are protected.' });
        if (manual.revokedAt ? Boolean(alias) : alias?.categoryId !== categoryId) {
          throw new ConflictException({ code: 'CONFLICT', message: 'Manual alias state is inconsistent.' });
        }
        if (!manual.revokedAt) {
          await tx.categorySlugAlias.delete({ where: { slug, categoryId } });
          await tx.categoryManualAlias.update({ where: { slug, categoryId }, data: { revokedAt: new Date(), revokeReason: reason } });
          await this.audit.record({ actorId, action: 'catalog.category.historical_alias_revoked', entityType: 'Category', entityId: categoryId, requestId: getRequestId(), after: { slug, reason } }, tx);
        }
        return { response: { data: { slug, revoked: !manual.revokedAt } }, resourceType: 'Category', resourceId: categoryId };
      },
    });
  }

  private assertHistoricalAliasSlug(slug: string): void {
    if (!isCanonicalSlug(slug)) throw this.historicalAliasNotFound();
  }

  private historicalAliasNotFound(): NotFoundException {
    return new NotFoundException({ code: 'NOT_FOUND', message: 'Historical category alias not found.' });
  }

  async listCategories(includeDemo = false): Promise<CategoryListResponse> {
    const categories = await this.prisma.category.findMany({ where: includeDemo ? {} : publicCategoryWhere, orderBy: { name: 'asc' }, include: { imageAsset: { include: { renditions: true } }, _count: { select: { products: { where: { status: ProductStatus.ACTIVE, ...(includeDemo ? {} : publicProductWhere) } } } } } });
    const counts = new Map(categories.map(category => [category.id, category._count.products]));
    const parents = new Map(categories.map(category => [category.id, category.parentId]));
    const remainingChildren = new Map<string, number>();
    for (const category of categories) if (category.parentId) remainingChildren.set(category.parentId, (remainingChildren.get(category.parentId) ?? 0) + 1);
    const ready = categories.filter(category => !remainingChildren.has(category.id)).map(category => category.id);
    while (ready.length) {
      const id = ready.pop()!;
      const parent = parents.get(id);
      if (!parent || !counts.has(parent)) continue;
      counts.set(parent, counts.get(parent)! + counts.get(id)!);
      const remaining = remainingChildren.get(parent)! - 1;
      remainingChildren.set(parent, remaining);
      if (remaining === 0) ready.push(parent);
    }
    return { data: { items: categories.map(category => ({ id: category.id, name: category.name, slug: category.slug, parentId: category.parentId, productCount: counts.get(category.id)!, ...this.imageMetadata(category), ...seoMetadata(category), seoIntro: category.seoIntro, image: this.imageProjection(category.imageAsset), thumbnail: this.categoryThumbnail(category.imageAsset) })) } };
  }

  async resolveCategoryAlias(slug: string) {
    if (!isCanonicalSlug(slug)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category alias not found.' });
    const alias = await this.prisma.categorySlugAlias.findUnique({ where: { slug }, select: { category: { select: { slug: true, id: true } } } });
    if (!alias || !await this.prisma.category.findFirst({ where: { id: alias.category.id, ...publicCategoryWhere }, select: { id: true } })) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category alias not found.' });
    return { data: { slug: alias.category.slug } };
  }

  async categoryGuideOptions({ q, page }: CategoryGuideQueryDto): Promise<CategoryGuideOptionsResponse> {
    const term = q?.trim();
    const rows = await this.prisma.blogPost.findMany({
      where: { ...livePosts(), ...(term ? { OR: [
        { title: { contains: term, mode: 'insensitive' } }, { slug: { contains: term, mode: 'insensitive' } },
      ] } : {}) },
      select: guideOptionSelect, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * 20, take: 21,
    });
    return { data: { items: rows.slice(0, 20), hasMore: rows.length > 20 } };
  }

  async getCategorySeo(slug: string) {
    // One statement and one publication snapshot, even when metadata and links are both present.
    type Row = Pick<Category, 'seoTitle' | 'seoDescription' | 'seoOgTitle' | 'seoOgDescription' | 'seoIntro' | 'seoBodyHtml' | 'seoFaq'> & { guides: CategoryGuideLink[] };
    const [category] = await this.prisma.$queryRaw<Row[]>`
      SELECT c."seoTitle", c."seoDescription", c."seoOgTitle", c."seoOgDescription",
             c."seoIntro", c."seoBodyHtml", c."seoFaq",
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object('slug', p.slug, 'label', COALESCE(g.label, p.title)) ORDER BY g.position)
               FROM "CategoryGuide" g JOIN "BlogPost" p ON p.id = g."postId"
               WHERE g."categoryId" = c.id AND p.status = 'PUBLISHED' AND p."publishedAt" <= ${new Date()}
             ), '[]'::jsonb) AS guides
      FROM "Category" c WHERE c.slug = ${slug} AND ${publicCatalogCategorySql()}`;
    if (!category) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category not found.' });
    return this.categorySeoResponse(category);
  }

  async getAdminCategorySeo(id: string) {
    const category = await this.prisma.category.findUnique({ where: { id }, select: {
      seoTitle: true, seoDescription: true, seoOgTitle: true, seoOgDescription: true, seoIntro: true, seoBodyHtml: true, seoFaq: true,
      guides: { orderBy: { position: 'asc' }, select: { postId: true, label: true,
        post: { select: { ...guideOptionSelect, status: true, publishedAt: true } },
      } },
    } });
    if (!category) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category not found.' });
    const now = new Date();
    const guides = category.guides.map(({ postId, label, post }): CategoryGuideSelection => ({
      postId, label, post: post.status === 'PUBLISHED' && post.publishedAt && post.publishedAt <= now
        ? { id: post.id, title: post.title, slug: post.slug } : null,
    }));
    return this.categorySeoResponse({ ...category, guides });
  }

  private categorySeoResponse<T extends { seoBodyHtml: string | null }>(category: T) {
    return { data: { ...category, seoBodyHtml: category.seoBodyHtml === null ? null : this.sanitizeDescription(category.seoBodyHtml, { images: 'drop' }).html } };
  }

  async categoryFilters(categoryId: string, query: Partial<ProductListQueryDto> = {}) {
    const ids = await this.publicCategoryIds(categoryId);
    if (!ids.length) return { data: { attributes: [], brandCounts: [] } };
    // Brand is a single-choice facet. Count all alternatives before pagination,
    // retaining every other public listing constraint, including descendants.
    const matched = filteredCatalogSql({ ...query, brandId: undefined }, ids,
      Boolean(query.minPrice || query.maxPrice || query.discounted === 'true'));
    const brandCounts = await this.prisma.$queryRaw<Array<{ brandId: string; count: number }>>(Prisma.sql`
      SELECT product."brandId", COUNT(*)::integer AS count
      FROM (${matched}) eligible JOIN "Product" product ON product.id = eligible.id
      WHERE product."brandId" IS NOT NULL
      GROUP BY product."brandId" ORDER BY product."brandId"`);
    const rows = await this.prisma.$queryRaw<Array<{ code: string; name: string; optionCode: string; label: string }>>(Prisma.sql`
      SELECT DISTINCT a.code, a.name, o.code AS "optionCode", o.label
      FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p.id
      JOIN "ProductVariantAttributeValue" av ON av."variantId" = v.id
      JOIN "AttributeDefinition" a ON a.id = av."attributeId"
      JOIN "AttributeOption" o ON o.id = av."optionId"
      WHERE p.status = 'ACTIVE' AND ${publicCatalogProductSql()} AND p."categoryId" IN (${Prisma.join(ids)}) AND v."isActive" AND v.status = 'ACTIVE' AND a.status = 'ACTIVE' AND o.status = 'ACTIVE'
      ORDER BY a.code, o.code LIMIT 201`);
    // A truncated facet could hide valid values. Omit it rather than pretend it is complete.
    if (rows.length > 200) return { data: { attributes: [], brandCounts } };
    const groups = new Map<string, { code: string; name: string; options: Array<{ code: string; label: string }> }>();
    for (const row of rows) {
      const group = groups.get(row.code) ?? { code: row.code, name: row.name, options: [] };
      group.options.push({ code: row.optionCode, label: row.label }); groups.set(row.code, group);
    }
    return { data: { attributes: [...groups.values()].slice(0, 8), brandCounts } };
  }

  async categoryTree(): Promise<CategoryTreeResponse> {
    const rows = await this.prisma.category.findMany({ where: publicCategoryWhere, orderBy: { name: 'asc' }, include: { children: true } });
    const nodes = new Map<string, CategoryTreeNode>(rows.map(row => [row.id, { ...this.imageMetadata(row), ...seoMetadata(row), seoIntro: row.seoIntro, id: row.id, name: row.name, slug: row.slug, parentId: row.parentId, children: [], createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }]));
    for (const node of nodes.values()) if (node.parentId && nodes.has(node.parentId)) nodes.get(node.parentId)!.children.push(node);
    return { data: { tree: [...nodes.values()].filter(node => node.parentId === null) } };
  }

  private imageMetadata(row: ImageFields) { return { imageAssetId: row.imageAssetId ?? null, imageAlt: row.imageAlt ?? null, shopOrder: row.shopOrder ?? 0, shopFeatured: row.shopFeatured ?? false }; }
  private categorySeoInput(input: CategoryCreateDto | CategoryUpdateDto) {
    const faq = input.seoFaq?.map(entry => ({ question: entry.question.trim(), answer: entry.answer.trim() }));
    if (faq && (faq.some(entry => entry.question.length < 5 || entry.answer.length < 10) || new Set(faq.map(entry => entry.question.normalize('NFKC').replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').toLocaleLowerCase('fa-IR'))).size !== faq.length)) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Category FAQ entries must be meaningful and questions unique.' });
    return {
      ...seoInput(input),
      ...(input.seoIntro === undefined ? {} : { seoIntro: input.seoIntro?.trim() || null }),
      ...(input.seoBodyHtml === undefined ? {} : { seoBodyHtml: input.seoBodyHtml === null ? null : this.sanitizeDescription(input.seoBodyHtml, { images: 'drop' }).html }),
      ...(faq === undefined ? {} : { seoFaq: faq }),
    };
  }
  /** Compact homepage cards use existing versioned media rows, not guessed object keys.
   * Keep full projection for metadata/Admin. Legacy assets without a thumbnail
   * may still have a card rendition; if neither exists the UI keeps its original fallback. */
  private categoryThumbnail(asset: { state: string; renditions: PublicRenditionRow[] } | null | undefined) {
    if (asset?.state !== 'READY') return null;
    for (const purpose of ['THUMBNAIL', 'CARD']) {
      for (const format of ['webp', 'jpeg']) {
        const rendition = asset.renditions.find(item => item.purpose === purpose && item.format === format && item.width > 0 && item.height > 0);
        if (rendition) return widestRenditionProjection(this.mediaOrigin(), [rendition]);
      }
    }
    return null;
  }
  private imageProjection(asset: { state: string; renditions: PublicRenditionRow[] } | null | undefined) {
    return asset?.state === 'READY' ? widestRenditionProjection(this.config?.get('PUBLIC_MEDIA_ORIGIN', { infer: true }) ?? 'http://localhost:9000/products', asset.renditions) : null;
  }
  private async imageInput(tx: Prisma.TransactionClient, input: ImageFields) {
    const { imageAssetId, imageAlt, shopOrder, shopFeatured } = input;
    if (imageAssetId !== undefined) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892600)`;
      if (imageAssetId && !await tx.productMedia.findFirst({ where: { id: imageAssetId, assetScope: 'STOREFRONT', state: 'READY', kind: 'IMAGE' }, select: { id: true } })) throw new BadRequestException({ code: 'INVALID_MEDIA', message: 'Choose a ready storefront image.' });
    }
    return { ...(imageAssetId !== undefined ? { imageAssetId } : {}), ...(imageAlt !== undefined ? { imageAlt: imageAlt?.trim() || null } : {}), ...(shopOrder !== undefined ? { shopOrder } : {}), ...(shopFeatured !== undefined ? { shopFeatured } : {}) };
  }

  private productInclude() { return { brand: { include: { _count: { select: { products: true } } } }, category: { include: { _count: { select: { products: true } } } }, variants: true } as const; }
  private adminProductInclude() { return { brand: { include: { _count: { select: { products: true } } } }, category: { include: { _count: { select: { products: true } } } }, media: { where: { state: 'READY' as const, kind: 'IMAGE' as const }, orderBy: { position: 'asc' as const }, include: { renditions: true } }, attributes: { include: { attribute: { select: { code: true, name: true } } }, orderBy: { attribute: { code: 'asc' as const } } }, variants: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] as Prisma.ProductVariantOrderByWithRelationInput[], include: { attributeValues: { include: { attribute: { select: { code: true, name: true } }, option: { select: { code: true, label: true } } } } } } } as const; }
  private publicImageMediaFilter() { return { state: 'READY' as const, kind: 'IMAGE' as const, altText: { not: null }, width: { not: null }, height: { not: null } } as const; }
  private publicListMediaInclude() { return { variants: { where: { isActive: true, status: 'ACTIVE' as const }, orderBy: [{ salePrice: 'asc' }, { id: 'asc' }] as Prisma.ProductVariantOrderByWithRelationInput[], select: { salePrice: true, priceRecords: publicPriceHistory(), inventory: { select: { available: true } } } }, media: { where: { ...this.publicImageMediaFilter(), role: 'PRIMARY' as const }, take: 1, include: { renditions: { where: { purpose: 'CARD' }, orderBy: { format: 'asc' as const } } } } } as const; }
  private publicProductInclude() {
    return {
      brand: { include: { _count: { select: { products: { where: { status: ProductStatus.ACTIVE } } } } } },
      category: { include: { _count: { select: { products: { where: { status: ProductStatus.ACTIVE } } } } } },
      attributes: { include: { attribute: { select: { code: true, name: true } } } },
      variants: {
        where: { isActive: true, status: 'ACTIVE' as const },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] as Prisma.ProductVariantOrderByWithRelationInput[],
        include: { priceRecords: publicPriceHistory(), attributeValues: { include: {
          attribute: { select: { code: true, name: true } },
          option: { select: { code: true, label: true } },
        } } },
      },
      media: { where: this.publicImageMediaFilter(), orderBy: { position: 'asc' as const }, include: { renditions: { orderBy: { width: 'asc' as const } } } },
    } as const;
  }
  private categoryInclude() { return { children: true } as const; }
  private productListItem(row: { id: string; name: string; slug: string; status: ProductStatus; brandId: string | null; categoryId: string | null; createdAt: Date; updatedAt: Date; media?: PublicMediaRow[]; variants?: Array<{ salePrice: bigint; priceRecords?: Array<{salePrice: bigint}>; inventory?: Array<{ available: number }> }> }) { const prices = row.variants?.map(variant => variant.salePrice) ?? []; const startingPrice = prices.length ? { amount: prices.reduce((lowest, price) => price < lowest ? price : lowest, prices[0]!).toString(), currency: 'IRR' as const } : null; const isStartingPrice = prices.length > 1 && prices.some(price => price !== prices[0]); const lowest = row.variants?.reduce((a, b) => b.salePrice < a.salePrice ? b : a, row.variants[0]!); const previousPrice = verifiedPreviousPrice(lowest); const primary = row.media && row.media[0] && row.media[0].kind === 'IMAGE' && row.media[0].altText !== null && row.media[0].width !== null && row.media[0].height !== null ? this.publicImage(row.media[0]) : null; return { id: row.id, name: row.name, slug: row.slug, status: statusToApi(row.status), brandId: row.brandId, categoryId: row.categoryId, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), ...(row.media ? { primaryMedia: primary } : {}), ...(row.variants ? { startingPrice, isStartingPrice, previousPrice } : {}), ...(row.variants?.every(variant => variant.inventory !== undefined) ? { stockStatus: publicProductStockStatus(row.variants.map(variant => variant.inventory!)) } : {}) }; }
  private categoryNode(row: CategoryInput): CategoryTreeNode { return { ...this.imageMetadata(row), ...seoMetadata(row), seoIntro: row.seoIntro, seoBodyHtml: row.seoBodyHtml, id: row.id, name: row.name, slug: row.slug, parentId: row.parentId, children: (row.children ?? []).map(child => this.categoryNode(child)), createdAt: new Date(row.createdAt).toISOString(), updatedAt: new Date(row.updatedAt).toISOString() }; }
  private productDetail(row: ProductDetailRow) { return { ...this.productListItem(row), ...seoMetadata(row), version: row.version, description: this.descriptionProjection(row.description, row.media), brand: row.brand ? { id: row.brand.id, name: row.brand.name, slug: row.brand.slug, productCount: row.brand._count.products } : null, category: row.category ? { id: row.category.id, name: row.category.name, slug: row.category.slug, parentId: row.category.parentId, productCount: row.category._count.products } : null, attributes: row.attributes?.map(attribute => ({ attributeCode: attribute.attribute.code, attributeName: attribute.attribute.name, isVariantAxis: attribute.isVariantAxis, isRequired: attribute.isRequired })), variants: row.variants.map(variant => this.productVariantPrivateDetail(variant, row.attributes)) }; }
  private productDetailPublic(row: ProductDetailRow) { return { ...this.productListItem(row), ...seoMetadata(row), description: this.descriptionProjection(row.description, row.media), brand: row.brand ? { id: row.brand.id, name: row.brand.name, slug: row.brand.slug, productCount: row.brand._count.products } : null, category: row.category ? { id: row.category.id, name: row.category.name, slug: row.category.slug, parentId: row.category.parentId, productCount: row.category._count.products } : null, variants: row.variants.map(variant => this.productVariantPublic(variant, row.attributes)), media: (row.media ?? []).filter(media => media.kind === 'IMAGE').map(media => this.publicImage(media)) }; }
  private publicImage(media: PublicMediaRow): PublicProductMediaImage {
    if (media.kind !== 'IMAGE' || media.width === null || media.height === null || media.altText === null) throw new Error('Invalid ready public image projection.');
    return { id: media.id, kind: 'IMAGE', position: media.position, role: media.role as PublicProductMediaImage['role'], alt: media.altText, caption: media.caption, width: media.width, height: media.height, sources: media.renditions.map(rendition => ({ url: `${this.mediaOrigin().replace(/\/$/u, '')}/${rendition.objectKey.split('/').map(encodeURIComponent).join('/')}`, width: rendition.width, height: rendition.height, type: rendition.format === 'jpeg' ? 'image/jpeg' : `image/${rendition.format}` })) };
  }
  private mediaOrigin(): string {
    return this.config?.get('PUBLIC_MEDIA_ORIGIN', { infer: true }) ?? 'http://localhost:9000/products';
  }
  private descriptionProjection(fragment: string | null, media: PublicMediaRow[] | undefined): string | null {
    if (fragment === null) return null;
    const sanitized = this.sanitizeDescription(fragment, { images: 'preserve' });
    if (sanitized.html === null) return null;
    const images: ResolvedContentImage[] = (media ?? []).flatMap(mediaItem => {
      if (mediaItem.kind !== 'IMAGE') return [];
      const projection = widestRenditionProjection(this.mediaOrigin(), mediaItem.renditions);
      if (projection === null) return [];
      return [{ id: mediaItem.id, url: projection.url, width: projection.width, height: projection.height, alt: mediaItem.altText ?? '' }];
    });
    return rewriteDescriptionImages(sanitized.html, images);
  }
  private sanitizeDescription(input: string, options: { images: 'drop' | 'preserve' }) {
    try {
      return sanitizeDescriptionFragment(input, options);
    } catch (error) {
      if (error instanceof ContentTooLargeError) throw new UnprocessableEntityException({ code: 'DESCRIPTION_TOO_LARGE', message: error.message });
      throw error;
    }
  }
  private variantAttributeValues(variant: { attributeValues?: VariantAttributeValueRow[] }, attributes?: readonly { attributeId: string; isVariantAxis: boolean }[]) {
    return (variant.attributeValues ?? []).flatMap(value => {
      const configuration = attributes?.find(item => item.attributeId === value.attributeId);
      return configuration ? [{ attributeCode: value.attribute.code, attributeName: value.attribute.name, optionCode: value.option.code, optionLabel: value.option.label, isVariantAxis: configuration.isVariantAxis }] : [];
    });
  }
  private productVariantPublic(variant: VariantRow, attributes?: readonly ProductAttributeRow[]) { return { id: variant.id, sku: variant.sku, title: variant.title ?? undefined, salePrice: { amount: variant.salePrice.toString(), currency: 'IRR' as const }, previousPrice: verifiedPreviousPrice(variant), weightGrams: variant.weightGrams ?? undefined, isActive: variant.isActive, attributeValues: this.variantAttributeValues(variant, attributes), createdAt: variant.createdAt.toISOString(), updatedAt: variant.updatedAt.toISOString() }; }
  private productVariantBase(variant: VariantRow) { return { id: variant.id, sku: variant.sku, barcode: variant.barcode ?? undefined, title: variant.title ?? undefined, salePrice: { amount: variant.salePrice.toString(), currency: 'IRR' as const }, weightGrams: variant.weightGrams ?? undefined, isActive: variant.isActive, createdAt: variant.createdAt.toISOString(), updatedAt: variant.updatedAt.toISOString() }; }
  private productVariantPrivateDetail(variant: VariantRow, attributes?: readonly ProductAttributeRow[]) { return { ...this.productVariantBase(variant), costPrice: variant.costPrice === null ? null : { amount: variant.costPrice.toString(), currency: 'IRR' as const }, dimensions: { lengthCm: variant.lengthCm ?? undefined, widthCm: variant.widthCm ?? undefined, heightCm: variant.heightCm ?? undefined }, ...(logisticsView(variant) ? { logistics: logisticsView(variant) } : {}), ...(packingEvidenceView(variant) ? { packing: packingEvidenceView(variant) } : {}), ...(variant.inventoryUnit !== undefined ? { inventoryUnit: variant.inventoryUnit } : {}), status: variant.status as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED', version: variant.version, attributeValues: this.variantAttributeValues(variant, attributes) }; }
  private variantResponse(variant: PackingRow & { id: string; sku: string; barcode?: string | null; title?: string | null; costPrice: bigint | null; salePrice: bigint; weightGrams?: number | null; lengthCm?: number | null; widthCm?: number | null; heightCm?: number | null; status: string; isActive: boolean; version: number; createdAt: Date; updatedAt: Date; attributeValues?: VariantAttributeValueRow[] }) {
    return { id: variant.id, sku: variant.sku, barcode: variant.barcode ?? undefined, title: variant.title ?? undefined, costPrice: variant.costPrice === null ? null : { amount: variant.costPrice.toString(), currency: 'IRR' as const }, salePrice: { amount: variant.salePrice.toString(), currency: 'IRR' as const }, weightGrams: variant.weightGrams ?? undefined, dimensions: { lengthCm: variant.lengthCm ?? undefined, widthCm: variant.widthCm ?? undefined, heightCm: variant.heightCm ?? undefined }, ...(logisticsView(variant) ? { logistics: logisticsView(variant) } : {}), ...(packingEvidenceView(variant) ? { packing: packingEvidenceView(variant) } : {}), ...(variant.inventoryUnit !== undefined ? { inventoryUnit: variant.inventoryUnit } : {}), status: variant.status as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED', isActive: variant.isActive, version: variant.version, attributeValues: variant.attributeValues?.map(value => ({ attributeCode: value.attribute.code, attributeName: value.attribute.name, optionCode: value.option.code, optionLabel: value.option.label, isVariantAxis: true })), createdAt: variant.createdAt.toISOString(), updatedAt: variant.updatedAt.toISOString() };
  }
  private priceRecordResponse(record: { id: string; variantId: string; costPrice: bigint | null; salePrice: bigint; effectiveAt: Date; source: string; actorUserId: string | null; reason: string | null; requestId: string | null; createdAt: Date }) {
    return { id: record.id, variantId: record.variantId, costPrice: record.costPrice === null ? null : { amount: record.costPrice.toString(), currency: 'IRR' as const }, salePrice: { amount: record.salePrice.toString(), currency: 'IRR' as const }, effectiveAt: record.effectiveAt.toISOString(), source: record.source as 'ADMIN' | 'IMPORT' | 'SYSTEM', actorUserId: record.actorUserId, reason: record.reason, requestId: record.requestId, createdAt: record.createdAt.toISOString() };
  }
  private attributeSummary(attribute: { id: string; code: string; name: string; description: string | null; status: string; version: number; createdAt: Date; updatedAt: Date; _count: { options: number } }) {
    return { id: attribute.id, code: attribute.code, name: attribute.name, description: attribute.description, status: attribute.status as 'ACTIVE' | 'INACTIVE', optionCount: attribute._count.options, version: attribute.version, createdAt: attribute.createdAt.toISOString(), updatedAt: attribute.updatedAt.toISOString() };
  }
  private optionSummary(option: { id: string; code: string; label: string; status: string; version: number; createdAt: Date; updatedAt: Date }) {
    return { id: option.id, code: option.code, label: option.label, status: option.status as 'ACTIVE' | 'INACTIVE', version: option.version, createdAt: option.createdAt.toISOString(), updatedAt: option.updatedAt.toISOString() };
  }
  private attributeDetail(attribute: { id: string; code: string; name: string; description: string | null; status: string; version: number; createdAt: Date; updatedAt: Date; _count: { options: number }; options: Array<{ id: string; code: string; label: string; status: string; version: number; createdAt: Date; updatedAt: Date }> }) {
    return { ...this.attributeSummary(attribute), options: attribute.options.map(option => this.optionSummary(option)) };
  }
  private async loadGenerationContext(client: PrismaService | Prisma.TransactionClient, productId: string): Promise<GenerationContext> {
    const product = await client.product.findUnique({ where: { id: productId }, select: { slug: true, status: true, attributes: { orderBy: { attribute: { code: 'asc' } }, include: { attribute: { include: { options: { where: { status: 'ACTIVE' }, orderBy: { code: 'asc' } } } } } } } });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Product not found.' });
    return { slug: product.slug, status: product.status, requiredAttributes: product.attributes, axes: product.attributes.filter(axis => axis.isVariantAxis && axis.attribute.status === 'ACTIVE').map(axis => ({ id: axis.attribute.id, code: axis.attribute.code, name: axis.attribute.name, options: axis.attribute.options.map(option => ({ attributeId: axis.attribute.id, attributeCode: axis.attribute.code, attributeName: axis.attribute.name, optionId: option.id, optionCode: option.code, optionLabel: option.label })) })) };
  }
  private buildCombinations(context: GenerationContext, selection: Record<string, string[]>): GenerationCombination[] {
    if (!selection || typeof selection !== 'object' || Array.isArray(selection)) throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'optionSelection must be an object.' });
    const axisCodes = new Set(context.axes.map(axis => axis.code));
    const selectionCodes = Object.keys(selection);
    if (selectionCodes.some(code => !axisCodes.has(code)) || selectionCodes.length !== context.axes.length || context.axes.some(axis => !Array.isArray(selection[axis.code]) || selection[axis.code].length === 0)) {
      throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: 'optionSelection must contain one non-empty selection for every variant axis.' });
    }
    let combinations: GenerationOption[][] = [[]];
    for (const axis of context.axes) {
      const selected = new Set(selection[axis.code]);
      const options = axis.options.filter(option => selected.has(option.optionCode));
      if (options.length !== selected.size) throw new UnprocessableEntityException({ code: 'ATTRIBUTE_OPTION_INVALID', message: `One or more options are invalid for the ${axis.code} axis.` });
      combinations = combinations.flatMap(current => options.map(option => [...current, option]));
      if (combinations.length > VARIANT_COMBINATION_LIMIT) throw new UnprocessableEntityException({ code: 'COMBINATION_LIMIT_EXCEEDED', message: `Variant generation exceeds the ${VARIANT_COMBINATION_LIMIT} combination limit.`, details: { limit: VARIANT_COMBINATION_LIMIT } });
    }
    return combinations.map(values => ({ values, signature: combinationSignature(values.map(value => ({ attributeId: value.attributeId, optionId: value.optionId }))) }));
  }
  private combinationPreview(combination: GenerationCombination) {
    return { label: combination.values.map(value => `${value.attributeName}: ${value.optionLabel}`).join(' / ') || 'Default', combinationSignature: combination.signature, attributeValues: combination.values.map(value => ({ attributeCode: value.attributeCode, attributeName: value.attributeName, optionCode: value.optionCode, optionLabel: value.optionLabel, isVariantAxis: true })) };
  }
  private generatedSku(slug: string, combination: GenerationCombination) {
    return [slug, ...combination.values.map(value => value.optionCode)].join('-');
  }
  private generatedTitle(pattern: string | undefined, combination: GenerationCombination) {
    const labels = new Map(combination.values.map(value => [value.attributeCode, value.optionLabel]));
    return pattern?.replace(/\{([a-z0-9-]+)\}/gu, (_match, code: string) => labels.get(code) ?? '') || combination.values.map(value => value.optionLabel).join(' / ') || null;
  }
  private async assertCategoryParentDoesNotCreateCycle(tx: Prisma.TransactionClient, categoryId: string, parentId: string): Promise<void> {
    const visited = new Set<string>();
    let cursor: string | null = parentId;
    while (cursor) {
      if (cursor === categoryId || visited.has(cursor)) {
        throw new ConflictException({ code: 'CONFLICT', message: 'A category parent cannot create a hierarchy cycle.' });
      }
      visited.add(cursor);
      const parent: { parentId: string | null } | null = await tx.category.findUnique({ where: { id: cursor }, select: { parentId: true } });
      if (!parent) {
        throw new UnprocessableEntityException({ code: 'INVALID_REFERENCE', message: 'Category references an invalid parent.' });
      }
      cursor = parent.parentId;
    }
  }
  private async mapPrismaError<T>(operation: Promise<T>, resource: 'Brand' | 'Category' | 'Product' | 'Attribute' | 'Option'): Promise<T> {
    try {
      return await operation;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const fields = Array.isArray(error.meta?.target) ? (error.meta.target as string[]).join(', ') : 'unique value';
        if (resource === 'Product' && (fields === 'slug' || error.meta?.target === 'ProductUrlKey_pkey')) throw duplicateProductSlug();
        const article = resource === 'Attribute' || resource === 'Option' ? 'An' : 'A';
        throw new ConflictException({ code: 'CONFLICT', message: `${article} ${resource.toLowerCase()} with that ${fields} already exists.` });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ code: 'NOT_FOUND', message: `${resource} not found.` });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        throw new UnprocessableEntityException({ code: 'INVALID_REFERENCE', message: `${resource} references an invalid related resource.` });
      }
      throw error;
    }
  }
}
