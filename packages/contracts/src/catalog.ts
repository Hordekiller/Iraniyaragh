import type { ApiSuccess, Money } from './index';
import type { PublicProductMedia, PublicProductMediaImage } from './media';

export type CatalogStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type VariantStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
export type AttributeStatus = 'ACTIVE' | 'INACTIVE';

export type VariantDimensions = {
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
};

export type ShippingClass = 'STANDARD' | 'HEAVY' | 'LONG' | 'BULKY' | 'FRAGILE' | 'RESTRICTED' | 'FREIGHT_ONLY';
export type VariantLogisticsMeasurement = {
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  shippingClass: ShippingClass | null;
  measurementStatus: 'UNVERIFIED' | 'VERIFIED';
  measuredAt: string | null;
};

export type SkuPackingOrientation = 'FIXED' | 'UPRIGHT_90' | 'ALL_ORTHOGONAL';
export type SkuPackingStacking = 'SINGLE_LAYER_ONLY' | 'STACKING_ALLOWED';
export type SkuPackingMixing = 'DEDICATED' | 'SAME_GROUP';
export type FactoryPackageMeasurement = {
  grossGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
};
export type FactoryPackEvidence = {
  units: number;
  /** Null if measured gross weight and complete outer envelope are not known. */
  measurement: FactoryPackageMeasurement | null;
};
export type FactoryCartonEvidence = FactoryPackEvidence & {
  /** True only when the carton is explicitly known to consist of whole factory packs. */
  containsFactoryPacks: boolean | null;
};
export type SkuPackingHandling = {
  orientation: SkuPackingOrientation;
  stacking: SkuPackingStacking;
  mixing: SkuPackingMixing;
  compatibilityGroup: string | null;
};
export type VariantPackingEvidence = {
  factoryPack: FactoryPackEvidence | null;
  carton: FactoryCartonEvidence | null;
  handling: SkuPackingHandling | null;
  /** Attestation of supplied facts, not permission to ship or proof of complete carton data. */
  measurementStatus: 'UNVERIFIED' | 'VERIFIED';
  measuredAt: string | null;
};
export type VariantPackingUpdate = Omit<VariantPackingEvidence, 'measurementStatus' | 'measuredAt'> & {
  /** Explicit full replacement. Null groups remain unknown. */
  verify: boolean;
};

export type VariantAttributeValuePayload = {
  attributeCode: string;
  optionCode: string;
};

export type VariantAttributeValue = {
  attributeCode: string;
  attributeName: string;
  optionCode: string;
  optionLabel: string;
  isVariantAxis: boolean;
};

export type AttributeOptionPayload = {
  code: string;
  label: string;
  status?: AttributeStatus;
};

export type AttributeDefinitionPayload = {
  code: string;
  name: string;
  description?: string;
  status?: AttributeStatus;
  options?: AttributeOptionPayload[];
};

export type ProductAttributeConfigurationPayload = {
  attributeCode: string;
  isVariantAxis: boolean;
  isRequired?: boolean;
};

export type CatalogImageFields = {
  imageAssetId?: string | null;
  imageAlt?: string | null;
  shopOrder?: number;
  shopFeatured?: boolean;
  image?: { url: string; width: number; height: number } | null;
};
export type CatalogImageInput = Omit<CatalogImageFields, 'image'>;

/** Optional reviewed overrides. Null clears an override and restores generated metadata. */
export type SeoMetadataFields = {
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoFocusKeyword?: string | null;
  seoOgTitle?: string | null;
  seoOgDescription?: string | null;
};
export type SeoEditorialFields = SeoMetadataFields & {
  seoIntro?: string | null;
  seoBodyHtml?: string | null;
  seoFaq?: Array<{ question: string; answer: string }>;
};
export type SeoPageRecord = Required<SeoMetadataFields> & { key: string; version: number; updatedAt: string | null; seoImageAssetId: string | null };
export type SeoPageListResponse = ApiSuccess<{ items: SeoPageRecord[] }>;
export type SeoPageResponse = ApiSuccess<{ page: SeoPageRecord }>;
export type SeoAuditKind = 'products' | 'categories' | 'brands' | 'blog';
export type SeoAuditIssue = 'automatic_title' | 'automatic_description' | 'missing_content' | 'missing_alt' | 'duplicate_title' | 'duplicate_description';
export type SeoAuditResponse = ApiSuccess<{
  kind: SeoAuditKind;
  issue: SeoAuditIssue;
  items: Array<{ id: string; name: string; slug: string; titleSource: 'manual' | 'automatic'; descriptionSource: 'manual' | 'automatic' }>;
  counts: Record<SeoAuditIssue, number | null>;
  meta: { page: number; perPage: number; total: number; pages: number };
  checkedAt: string;
  source: 'database';
}>;
export type SeoBulkKind = 'products' | 'categories' | 'brands';
export type SeoBulkMode = 'generate' | 'reset';
export type SeoBulkField = 'seoTitle' | 'seoDescription';
export type SeoBulkInput = { kind: SeoBulkKind; mode: SeoBulkMode; ids: string[]; fields: SeoBulkField[] };
export type SeoBulkPreviewResponse = ApiSuccess<SeoBulkInput & { proposals: Array<{
  id: string; name: string; slug: string; seoTitle: string | null; seoDescription: string | null;
  nextTitle: string | null; nextDescription: string | null; changedFields: SeoBulkField[];
}>; previewDigest: string; changedCount: number }>;
export type SeoBulkApplyResponse = ApiSuccess<{ appliedCount: number; previewDigest: string }>;

export type CategoryNode = CatalogImageFields & SeoEditorialFields & {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  children: CategoryNode[];
  createdAt: string;
  updatedAt: string;
};

export type CategoryTreeResponse = ApiSuccess<{ tree: CategoryNode[] }>;

export type CategorySummary = CatalogImageFields & SeoEditorialFields & {
  /** A ready compact rendition of the same selected image; older responses may omit it. */
  thumbnail?: NonNullable<CatalogImageFields['image']> | null;
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  productCount: number;
};

export type CategoryListResponse = ApiSuccess<{ items: CategorySummary[] }>;

export type CategoryGuideInput = { postId: string; label?: string | null };
export type CategoryGuideOption = { id: string; slug: string; title: string };
export type CategoryGuideSelection = CategoryGuideInput & { post: CategoryGuideOption | null };
export type CategoryGuideLink = { slug: string; label: string };
export type CategoryGuideOptionsResponse = ApiSuccess<{ items: CategoryGuideOption[]; hasMore: boolean }>;
export type CategoryEditorial<T> = {
  seoBodyHtml: string | null;
  seoFaq: Array<{ question: string; answer: string }>;
  guides: T[];
};

export type CategoryCreateRequest = CatalogImageInput & SeoEditorialFields & {
  guides?: CategoryGuideInput[];
  name: string;
  slug: string;
  parentId?: string;
};

export type CategoryUpdateRequest = CatalogImageInput & SeoEditorialFields & {
  guides?: CategoryGuideInput[];
  name?: string;
  slug?: string;
  parentId?: string | null;
};

export type CategoryAliasRegistrationResponse = ApiSuccess<{ slug: string; canonicalSlug: string; created: boolean }>;
export type CategoryAliasStatusResponse = ApiSuccess<{
  slug: string;
  categoryId: string;
  canonicalSlug: string;
  status: 'active' | 'revoked' | 'protected';
  evidence: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}>;
export type CategoryAliasRevocationResponse = ApiSuccess<{ slug: string; revoked: boolean }>;

export type CategoryResponse = ApiSuccess<{ category: CategoryNode }>;

export type BrandSummary = CatalogImageFields & SeoMetadataFields & { seoIntro?: string | null } & {
  id: string;
  name: string;
  slug: string;
  productCount: number;
};

export type BrandListResponse = ApiSuccess<{ items: BrandSummary[] }>;

export type BrandCreateRequest = CatalogImageInput & SeoMetadataFields & { seoIntro?: string | null } & {
  name: string;
  slug: string;
};

export type BrandUpdateRequest = CatalogImageInput & SeoMetadataFields & { seoIntro?: string | null } & {
  name?: string;
  slug?: string;
};

export type BrandResponse = ApiSuccess<{ brand: BrandSummary }>;

export type ProductVariantPayload = {
  sku: string;
  barcode?: string;
  title?: string;
  /** Unknown purchase cost is represented as null; it is never treated as zero. */
  costPrice?: Money | null;
  salePrice: Money;
  weightGrams?: number;
  status?: VariantStatus;
  dimensions?: VariantDimensions;
  attributeValues?: VariantAttributeValuePayload[];
};

export type ProductPayload = SeoMetadataFields & {
  name: string;
  slug: string;
  description?: string;
  brandId?: string;
  categoryId?: string;
  status?: CatalogStatus;
  attributeConfig?: ProductAttributeConfigurationPayload[];
  variants?: ProductVariantPayload[];
};

/** Creation starts as a draft; publication and archival use lifecycle commands. */
export type ProductCreateRequest = Omit<ProductPayload, 'status'> & { status?: 'DRAFT' };

export type ProductUpdateRequest = Partial<Omit<ProductPayload, 'variants'>> & {
  expectedVersion: number;
};

/**
 * Product description authoring command. `description` is `null` to clear the
 * content, otherwise a sanitized HTML fragment (see ADR-0016). Images carried
 * in the fragment must reference `READY` product-owned media via
 * `data-media-id`; the server rewrites embedded image nodes authoritatively.
 */
export type ProductDescriptionUpdateRequest = {
  /** At most 100,000 UTF-16 code units, including HTML markup. */
  description: string | null;
  expectedVersion: number;
};

export type ProductSlugUpdateRequest = { slug: string; expectedVersion: number };
/** A single-product relationship correction, never a brand rename or SKU edit. */
export type ProductBrandUpdateRequest = { brandId: string | null; expectedVersion: number };

export type ProductSeoUpdateRequest = SeoMetadataFields & { expectedVersion: number };

export type ProductListItem = {
  id: string;
  name: string;
  slug: string;
  status: CatalogStatus;
  brandId: string | null;
  categoryId: string | null;
  createdAt: string;
  updatedAt: string;
  primaryMedia?: PublicProductMediaImage | null;
  /** Lowest active-variant sale price, in IRR. Public catalog read model. */
  startingPrice?: Money | null;
  /** True only when active sellable variants have different sale prices. */
  isStartingPrice?: boolean;
  previousPrice?: Money | null;
  /** Public status only; warehouse quantities are never exposed. */
  stockStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
};

export type ProductListQuery = {
  page?: number;
  perPage?: number;
  search?: string;
  status?: CatalogStatus;
  brandId?: string;
  categoryId?: string;
  sortBy?: 'name' | 'createdAt' | 'updatedAt' | 'popular' | 'price' | 'relevance';
  minPrice?: string; maxPrice?: string; available?: string; discounted?: string; slugs?: string; ids?: string; attributes?: string;
  sortDir?: 'asc' | 'desc';
};

/** Staff-only evidence filter; public catalog queries do not accept it. */
export type LogisticsCompletenessFilter = 'MISSING_LOGISTICS' | 'MISSING_PACKING' | 'MISSING_EITHER';
export type AdminProductListQuery = ProductListQuery & { logisticsCompleteness?: LogisticsCompletenessFilter };
export type LogisticsCompletenessSummary = {
  filter: LogisticsCompletenessFilter;
  /** Distinct active matching variants across the current product filters and all result pages. Packing applies only to PIECE SKUs. */
  matchingVariantCount: number;
};

export type ProductListMeta = {
  page: number;
  perPage: number;
  total: number;
  pages: number;
};

export type ProductListResponse = ApiSuccess<{
  items: ProductListItem[];
  meta: ProductListMeta;
}>;

export type AdminProductListResponse = ApiSuccess<ProductListResponse['data'] & { logisticsSummary?: LogisticsCompletenessSummary }>;

export type ProductVariant = Omit<ProductVariantPayload, 'status' | 'attributeValues'> & {
  id: string;
  status?: VariantStatus;
  isActive: boolean;
  version?: number;
  /** Staff-only logistics data; absence in public/legacy responses is intentional. */
  logistics?: VariantLogisticsMeasurement;
  packing?: VariantPackingEvidence;
  /** Persisted inventory quantity unit for staff packing verification; omitted in public/legacy responses. */
  inventoryUnit?: string;
  attributeValues?: VariantAttributeValue[];
  createdAt: string;
  updatedAt: string;
};

export type ProductAttributeConfiguration = {
  attributeCode: string;
  attributeName: string;
  isVariantAxis: boolean;
  isRequired: boolean;
};

export type ProductDetail = ProductListItem & SeoMetadataFields & {
  description: string | null;
  brand: BrandSummary | null;
  category: CategorySummary | null;
  version?: number;
  attributes?: ProductAttributeConfiguration[];
  variants: ProductVariant[];
};

export type ProductDetailResponse = ApiSuccess<{ product: ProductDetail }>;

export type ProductVariantPublic = Omit<
  ProductVariant,
  'barcode' | 'costPrice'
> & {
  /** Prior retail price verified against this exact public SKU's history. */
  previousPrice?: Money | null;
};

export type ProductDetailPublic = ProductListItem & SeoMetadataFields & {
  description: string | null;
  brand: BrandSummary | null;
  category: CategorySummary | null;
  variants: ProductVariantPublic[];
  media: PublicProductMedia[];
};

export type ProductDetailPublicResponse = ApiSuccess<{
  product: ProductDetailPublic;
}>;

export type ProductStatusAction =
  { action: 'publish' } | { action: 'unpublish' } | { action: 'archive' };

export type ProductStatusResponse = ApiSuccess<{ product: ProductDetail }>;

export type AttributeOptionSummary = {
  id: string;
  code: string;
  label: string;
  status: AttributeStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type AttributeDefinitionSummary = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  status: AttributeStatus;
  optionCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type AttributeDefinitionDetail = AttributeDefinitionSummary & {
  options: AttributeOptionSummary[];
};

export type AttributeDefinitionCreateRequest = AttributeDefinitionPayload;

export type AttributeDefinitionUpdateRequest = {
  name?: string;
  description?: string | null;
  status?: AttributeStatus;
  expectedVersion: number;
};

export type AttributeOptionCreateRequest = AttributeOptionPayload;

export type AttributeOptionUpdateRequest = {
  label?: string;
  status?: AttributeStatus;
  expectedVersion: number;
};

export type AttributeListResponse = ApiSuccess<{
  items: AttributeDefinitionSummary[];
}>;
export type AttributeDefinitionResponse = ApiSuccess<{
  attribute: AttributeDefinitionDetail;
}>;
export type AttributeOptionResponse = ApiSuccess<{
  option: AttributeOptionSummary;
}>;

export type ProductVariantUpdateRequest = {
  barcode?: string | null;
  title?: string | null;
  weightGrams?: number | null;
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  shippingClass?: ShippingClass | null;
  /** Requires explicit complete measured weight, dimensions and class. */
  verifyLogistics?: boolean;
  packing?: VariantPackingUpdate;
  expectedVersion: number;
};

export type ProductVariantAttributesUpdateRequest = {
  expectedVersion: number;
  values: VariantAttributeValuePayload[];
};

export type ProductVariantStatusRequest = {
  status: VariantStatus;
  expectedVersion: number;
};

export type VariantPriceSource = 'ADMIN' | 'IMPORT' | 'SYSTEM';

export type VariantPriceRecord = {
  id: string;
  variantId: string;
  costPrice: Money | null;
  salePrice: Money;
  effectiveAt: string;
  source: VariantPriceSource;
  actorUserId: string | null;
  reason: string | null;
  requestId: string | null;
  createdAt: string;
};

export type VariantPriceUpdateRequest = {
  /** Omitted preserves the current value; null explicitly records unknown cost. */
  costPrice?: Money | null;
  salePrice: Money;
  reason?: string;
  effectiveAt?: string;
  expectedVersion: number;
};

export type ProductVariantResponse = ApiSuccess<{ variant: ProductVariant }>;
export type VariantPriceResponse = ApiSuccess<{
  variant: ProductVariant;
  record: VariantPriceRecord;
}>;
export type VariantPriceHistoryResponse = ApiSuccess<{
  items: VariantPriceRecord[];
  meta: ProductListMeta;
}>;

export type VariantGeneratePreviewRequest = {
  optionSelection: Record<string, string[]>;
};

export type VariantCombinationPreview = {
  label: string;
  combinationSignature: string;
  attributeValues: VariantAttributeValue[];
};

export type VariantGeneratePreviewResponse = ApiSuccess<{
  combinations: VariantCombinationPreview[];
  total: number;
  limit: number;
}>;

export type VariantGenerateRequest = VariantGeneratePreviewRequest & {
  costPrice?: Money | null;
  salePrice: Money;
  titlePattern?: string;
};

export type VariantGenerateResponse = ApiSuccess<{
  variants: ProductVariant[];
}>;

export const CATALOG_IMPORT_WORKBOOK_VERSION = '1' as const;

export type CatalogImportStatus = 'UPLOADED' | 'READY' | 'COMMITTED' | 'FAILED';
export type CatalogImportAction = 'create' | 'update' | 'unchanged' | 'error';
export type CatalogImportErrorCode =
  | 'DUPLICATE_SKU'
  | 'DUPLICATE_BARCODE'
  | 'DUPLICATE_VARIANT_COMBINATION'
  | 'SKU_CHANGE_NOT_ALLOWED'
  | 'ATTRIBUTE_OPTION_INVALID'
  | 'IMPORT_VALIDATION'
  | 'IMPORT_TOO_LARGE'
  | 'COMBINATION_LIMIT_EXCEEDED'
  | 'IMPORT_NOT_AVAILABLE';

export type CatalogImportSummary = {
  products: {
    create: number;
    update: number;
    unchanged: number;
    error: number;
  };
  variants: {
    create: number;
    update: number;
    unchanged: number;
    error: number;
  };
  attributes: {
    create: number;
    update: number;
    unchanged: number;
    error: number;
  };
  options: { create: number; update: number; unchanged: number; error: number };
};

export type CatalogImportIssue = {
  sheet: string;
  rowNumber: number;
  key: string | null;
  code: CatalogImportErrorCode;
  message: string;
};

export type CatalogImportReportItem = {
  sheet: string;
  key: string;
  action: CatalogImportAction;
  warnings: string[];
};

export type CatalogImportDryRunReport = {
  importId: string;
  status: CatalogImportStatus;
  summary: CatalogImportSummary;
  issues: CatalogImportIssue[];
  items: CatalogImportReportItem[];
  truncated: boolean;
  totalRows: number;
};

export type CatalogImportCommitResult = {
  importId: string;
  status: CatalogImportStatus;
  committedAt: string;
  summary: CatalogImportSummary;
  errorCount: number;
};

export type CatalogImportUploadResponse = ApiSuccess<{
  report: CatalogImportDryRunReport;
}>;
export type CatalogImportDryRunResponse = ApiSuccess<{
  report: CatalogImportDryRunReport;
}>;
export type CatalogImportCommitResponse = ApiSuccess<{
  result: CatalogImportCommitResult;
}>;
export type CatalogImportDetailResponse = ApiSuccess<{
  report: CatalogImportDryRunReport;
}>;

export type CatalogExportQuery = {
  status?: CatalogStatus;
  brandId?: string;
  categoryId?: string;
};

export const MAX_PRODUCT_COMPLEMENTS = 6;

export type ProductComplementSummary = Pick<ProductListItem, 'id' | 'slug' | 'name'>;
export type ProductComplementsConfig = { version: number; items: ProductComplementSummary[] };
export type ProductComplementsAdminResponse = ApiSuccess<{ config: ProductComplementsConfig }>;
export type ProductComplementsResponse = ApiSuccess<{ items: ProductComplementSummary[] }>;
export type ProductComplementsUpdate = { expectedVersion: number; productIds: string[] };
