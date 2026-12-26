/**
 * Inactive staff-only, page-scoped logistics report and offline preparation.
 * The existing listProducts/getProduct authenticated GET functions are the
 * only intended reader. No UI/download entrypoint, mutation call, client-wide
 * page loop, guessed measurements, or automatic attestation is included.
 */
import type {
  AdminProductListQuery, AdminProductListResponse, LogisticsCompletenessFilter,
  LogisticsCompletenessSummary, ProductDetail, ProductDetailResponse, ProductListMeta, ProductVariant,
  ShippingClass, VariantPackingEvidence,
} from '@iranyaragh/contracts';

export const SKU_REPORT_MAX_PRODUCTS_PER_PAGE = 20;
export const SKU_REPORT_MAX_VARIANTS_PER_PAGE = 500;
export const SKU_REPORT_MAX_PREPARATION_ROWS = 100;
const MAX_INT = 2_147_483_647;
const FILTERS = ['MISSING_LOGISTICS', 'MISSING_PACKING', 'MISSING_EITHER'] as const;
const CLASSES = ['STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY'] as const;

type ReportQuery = Pick<AdminProductListQuery, 'search' | 'status' | 'brandId' | 'categoryId'> & {
  page: number; perPage: number;
  logisticsCompleteness: LogisticsCompletenessFilter;
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  sortDir?: 'asc' | 'desc';
};
type StaffSession = { userId: string; sessionId: string; permissions: readonly string[] };
type SessionReader = () => StaffSession | null | undefined;

/** Structurally matches existing catalog-api.ts GET functions. */
export type LogisticsReportReader = {
  listProducts(query: AdminProductListQuery, signal?: AbortSignal): Promise<AdminProductListResponse['data']>;
  getProduct(id: string, signal?: AbortSignal): Promise<ProductDetailResponse['data']>;
};

type Measurements = {
  weightGrams: number; lengthMm: number; widthMm: number; heightMm: number; shippingClass: ShippingClass;
};
type AttestedPacking = Omit<VariantPackingEvidence, 'measurementStatus' | 'measuredAt'> & { measuredAt: string };
type Identity = Pick<StaffSession, 'userId' | 'sessionId'>;

export type LogisticsReportRow = {
  productId: string; productName: string; variantId: string; sku: string; inventoryUnit: string;
  expectedVersion: number;
  logisticsStatus: 'VERIFIED' | 'UNVERIFIED';
  /** Only verified raw grams/mm/class. Unverified legacy projections are never copied. */
  measurements: Measurements | null;
  logisticsMeasuredAt: string | null;
  packingStatus: 'VERIFIED_HANDLING' | 'UNVERIFIED' | 'NOT_APPLICABLE';
  /** Optional group facts remain null; handling attestation does not assert complete packing data. */
  packing: AttestedPacking | null;
};
export type LogisticsReportPage = {
  scope: 'OBSERVED_PAGE_NON_ATOMIC';
  identity: Identity; // in-memory authorization boundary, never included in CSV
  observedAt: string;
  filter: LogisticsCompletenessFilter; meta: ProductListMeta;
  /** Server list response, across its filters; not re-derived from current page. */
  serverSummary: LogisticsCompletenessSummary;
  rows: readonly LogisticsReportRow[];
};

export class LogisticsReportError extends Error {
  constructor(readonly code: 'FORBIDDEN' | 'STALE_SESSION' | 'ABORTED' | 'INVALID_QUERY' |
    'INVALID_OR_CHANGED_PAGE' | 'LIMIT_EXCEEDED' | 'INVALID_PREPARATION' | 'STALE_VERSION') {
    super(code);
    this.name = 'LogisticsReportError';
  }
}
function fail(code: LogisticsReportError['code']): never { throw new LogisticsReportError(code); }

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Reflect.ownKeys(value).length === keys.length && keys.every(key => {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    return !!desc?.enumerable && 'value' in desc && desc.value !== undefined;
  });
}
function allowed<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}
function safeInt(value: unknown, min: number, max = MAX_INT): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function identifier(value: unknown): value is string {
  // Prevent path injection into the existing getProduct(id) URL.
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,191}$/u.test(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.trim().length > 0;
}
function canonicalDate(value: unknown): value is string {
  return typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
function requireSession(read: SessionReader, expected?: Identity, write = false): Identity {
  const current = read();
  if (!current || !text(current.userId, 191) || !text(current.sessionId, 191) ||
      !Array.isArray(current.permissions) || !current.permissions.includes('catalog.read') ||
      (write && !current.permissions.includes('catalog.write'))) fail('FORBIDDEN');
  if (expected && (current.userId !== expected.userId || current.sessionId !== expected.sessionId)) fail('STALE_SESSION');
  return { userId: current.userId, sessionId: current.sessionId };
}
function requireActive(read: SessionReader, expected: Identity, signal?: AbortSignal): void {
  if (signal?.aborted) fail('ABORTED');
  requireSession(read, expected);
}
function checkedQuery(input: ReportQuery): ReportQuery {
  if (!safeInt(input.page, 1, 10_000) || !safeInt(input.perPage, 1, SKU_REPORT_MAX_PRODUCTS_PER_PAGE) ||
      !allowed(input.logisticsCompleteness, FILTERS) ||
      (input.search !== undefined && (typeof input.search !== 'string' || input.search.length > 200)) ||
      (input.brandId !== undefined && !identifier(input.brandId)) || (input.categoryId !== undefined && !identifier(input.categoryId)) ||
      (input.status !== undefined && !allowed(input.status, ['DRAFT', 'PUBLISHED', 'ARCHIVED'])) ||
      (input.sortBy !== undefined && !allowed(input.sortBy, ['name', 'createdAt', 'updatedAt'])) ||
      (input.sortDir !== undefined && !allowed(input.sortDir, ['asc', 'desc']))) fail('INVALID_QUERY');
  // The existing authenticated reader supports precisely these fields.
  return { page: input.page, perPage: input.perPage, logisticsCompleteness: input.logisticsCompleteness,
    ...(input.search !== undefined ? { search: input.search } : {}), ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.brandId !== undefined ? { brandId: input.brandId } : {}), ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
    ...(input.sortBy !== undefined ? { sortBy: input.sortBy } : {}), ...(input.sortDir !== undefined ? { sortDir: input.sortDir } : {}),
  };
}

function validatedMeasurements(value: unknown): Measurements | null {
  if (!exactRecord(value, ['weightGrams', 'lengthMm', 'widthMm', 'heightMm', 'shippingClass']) ||
      !safeInt(value.weightGrams, 1) || !safeInt(value.lengthMm, 1) || !safeInt(value.widthMm, 1) || !safeInt(value.heightMm, 1) ||
      !allowed(value.shippingClass, CLASSES)) return null;
  return { weightGrams: value.weightGrams, lengthMm: value.lengthMm, widthMm: value.widthMm, heightMm: value.heightMm, shippingClass: value.shippingClass };
}
function parsePackage(value: unknown) {
  if (!exactRecord(value, ['units', 'measurement']) || !safeInt(value.units, 1)) fail('INVALID_OR_CHANGED_PAGE');
  if (value.measurement === null) return { units: value.units, measurement: null };
  if (!exactRecord(value.measurement, ['grossGrams', 'lengthMm', 'widthMm', 'heightMm']) ||
      !safeInt(value.measurement.grossGrams, 1) || !safeInt(value.measurement.lengthMm, 1) ||
      !safeInt(value.measurement.widthMm, 1) || !safeInt(value.measurement.heightMm, 1)) fail('INVALID_OR_CHANGED_PAGE');
  return { units: value.units, measurement: { grossGrams: value.measurement.grossGrams, lengthMm: value.measurement.lengthMm,
    widthMm: value.measurement.widthMm, heightMm: value.measurement.heightMm } };
}

/** Uses the same required active evidence facts as #684, but never claims an atomic projection. */
function projectVariant(product: ProductDetail, variant: ProductVariant): LogisticsReportRow | null {
  if (!identifier(variant.id) || !text(variant.sku, 191) ||
      typeof variant.isActive !== 'boolean' || !allowed(variant.status, ['ACTIVE', 'INACTIVE', 'ARCHIVED'])) fail('INVALID_OR_CHANGED_PAGE');
  if (!variant.isActive || variant.status !== 'ACTIVE') return null;
  if (!safeInt(variant.version, 0) || !text(variant.inventoryUnit, 8) ||
      !variant.logistics || !allowed(variant.logistics.measurementStatus, ['VERIFIED', 'UNVERIFIED'])) fail('INVALID_OR_CHANGED_PAGE');
  const verified = variant.logistics.measurementStatus === 'VERIFIED';
  const measured = verified ? validatedMeasurements({ weightGrams: variant.weightGrams, lengthMm: variant.logistics.lengthMm,
    widthMm: variant.logistics.widthMm, heightMm: variant.logistics.heightMm, shippingClass: variant.logistics.shippingClass }) : null;
  const logisticsMeasuredAt = verified ? variant.logistics.measuredAt : null;
  if (verified && (!measured || !canonicalDate(logisticsMeasuredAt))) fail('INVALID_OR_CHANGED_PAGE');

  let packingStatus: LogisticsReportRow['packingStatus'] = 'NOT_APPLICABLE';
  let packing: AttestedPacking | null = null;
  if (variant.inventoryUnit === 'PIECE') {
    const raw = variant.packing;
    if (!raw || !allowed(raw.measurementStatus, ['VERIFIED', 'UNVERIFIED'])) fail('INVALID_OR_CHANGED_PAGE');
    packingStatus = 'UNVERIFIED';
    if (raw.measurementStatus === 'VERIFIED') {
      const h = raw.handling;
      if (!verified || !logisticsMeasuredAt || !canonicalDate(raw.measuredAt) ||
          Date.parse(raw.measuredAt) < Date.parse(logisticsMeasuredAt) || !h ||
          !allowed(h.orientation, ['FIXED', 'UPRIGHT_90', 'ALL_ORTHOGONAL']) ||
          !allowed(h.stacking, ['SINGLE_LAYER_ONLY', 'STACKING_ALLOWED']) ||
          !allowed(h.mixing, ['DEDICATED', 'SAME_GROUP']) ||
          (h.mixing === 'DEDICATED' ? h.compatibilityGroup !== null :
            typeof h.compatibilityGroup !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/u.test(h.compatibilityGroup)) ||
          (measured?.shippingClass === 'FRAGILE' && h.mixing !== 'DEDICATED')) fail('INVALID_OR_CHANGED_PAGE');
      const factoryPack = raw.factoryPack === null ? null : parsePackage(raw.factoryPack);
      let carton: AttestedPacking['carton'] = null;
      if (raw.carton !== null) {
        if (!exactRecord(raw.carton, ['units', 'measurement', 'containsFactoryPacks']) ||
            (raw.carton.containsFactoryPacks !== null && typeof raw.carton.containsFactoryPacks !== 'boolean')) fail('INVALID_OR_CHANGED_PAGE');
        carton = { ...parsePackage({ units: raw.carton.units, measurement: raw.carton.measurement }), containsFactoryPacks: raw.carton.containsFactoryPacks };
      }
      if (carton?.containsFactoryPacks === true && (!factoryPack || carton.units < factoryPack.units ||
          carton.units % factoryPack.units !== 0 ||
          (factoryPack.measurement && carton.measurement &&
            BigInt(carton.measurement.grossGrams) < BigInt(carton.units / factoryPack.units) * BigInt(factoryPack.measurement.grossGrams)))) fail('INVALID_OR_CHANGED_PAGE');
      for (const group of [factoryPack, carton]) {
        if (group?.measurement && (!measured || BigInt(group.measurement.grossGrams) < BigInt(group.units) * BigInt(measured.weightGrams))) fail('INVALID_OR_CHANGED_PAGE');
      }
      packing = { factoryPack, carton, handling: { ...h }, measuredAt: raw.measuredAt };
      packingStatus = 'VERIFIED_HANDLING';
    }
  }
  return { productId: product.id, productName: product.name, variantId: variant.id, sku: variant.sku,
    inventoryUnit: variant.inventoryUnit, expectedVersion: variant.version, logisticsStatus: verified ? 'VERIFIED' : 'UNVERIFIED',
    measurements: measured, logisticsMeasuredAt, packingStatus, packing };
}

function matches(filter: LogisticsCompletenessFilter, row: LogisticsReportRow) {
  const logisticsMissing = row.logisticsStatus === 'UNVERIFIED';
  const packingMissing = row.inventoryUnit === 'PIECE' && row.packingStatus === 'UNVERIFIED';
  return filter === 'MISSING_LOGISTICS' ? logisticsMissing :
    filter === 'MISSING_PACKING' ? packingMissing : logisticsMissing || packingMissing;
}

/**
 * One explicitly requested server page. At most 20 sequential detail GETs;
 * no recursive pagination or background refresh. If the list/details disagree
 * because an operator changed a SKU, fail the whole page instead of exporting
 * an apparently complete result. Still a non-atomic report across reads.
 */
export async function readSkuLogisticsReportPage(reader: LogisticsReportReader, readSession: SessionReader,
  requested: ReportQuery, signal?: AbortSignal): Promise<LogisticsReportPage> {
  const identity = requireSession(readSession);
  const query = checkedQuery(requested);
  const check = () => requireActive(readSession, identity, signal);
  check();
  const page = await reader.listProducts(query, signal);
  check();
  const { meta, logisticsSummary: summary, items } = page;
  if (!meta || meta.page !== query.page || meta.perPage !== query.perPage ||
      !safeInt(meta.total, 0, Number.MAX_SAFE_INTEGER) || !safeInt(meta.pages, 0, Number.MAX_SAFE_INTEGER) ||
      meta.pages !== Math.ceil(meta.total / query.perPage) ||
      !summary || summary.filter !== query.logisticsCompleteness || !safeInt(summary.matchingVariantCount, 0, Number.MAX_SAFE_INTEGER) ||
      summary.matchingVariantCount < meta.total || (meta.total === 0 && summary.matchingVariantCount !== 0) ||
      !Array.isArray(items) || items.length > query.perPage ||
      items.length !== Math.min(query.perPage, Math.max(0, meta.total - (query.page - 1) * query.perPage))) fail('INVALID_OR_CHANGED_PAGE');

  const productIds = new Set<string>();
  const variantIds = new Set<string>();
  const rows: LogisticsReportRow[] = [];
  let inspected = 0;
  for (const item of items) {
    check();
    if (!identifier(item?.id) || productIds.has(item.id) || !text(item.name, 500)) fail('INVALID_OR_CHANGED_PAGE');
    productIds.add(item.id);
    const { product } = await reader.getProduct(item.id, signal);
    check();
    if (!product || product.id !== item.id || product.name !== item.name || product.status !== item.status ||
        product.updatedAt !== item.updatedAt || !Array.isArray(product.variants)) fail('INVALID_OR_CHANGED_PAGE');
    inspected += product.variants.length;
    if (inspected > SKU_REPORT_MAX_VARIANTS_PER_PAGE) fail('LIMIT_EXCEEDED');
    let matched = false;
    for (const variant of product.variants) {
      if (!variant || !identifier(variant.id) || variantIds.has(variant.id)) fail('INVALID_OR_CHANGED_PAGE');
      variantIds.add(variant.id);
      const row = projectVariant(product, variant);
      if (row && matches(query.logisticsCompleteness, row)) { matched = true; rows.push(row); }
    }
    if (!matched) fail('INVALID_OR_CHANGED_PAGE');
  }
  if (rows.length > summary.matchingVariantCount) fail('INVALID_OR_CHANGED_PAGE');
  check();
  return { scope: 'OBSERVED_PAGE_NON_ATOMIC', identity, observedAt: new Date().toISOString(),
    filter: query.logisticsCompleteness, meta: { ...meta }, serverSummary: { ...summary }, rows };
}

/** Fields controlled by catalog input are always forced to spreadsheet text. */
function csvText(value: string | null | undefined): string {
  if (value == null) return '""';
  // Replace control characters (not ordinary spaces, Persian, quotes or commas).
  const safe = Array.from(value, char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : char;
  }).join('');
  return '"' + ("'" + safe).replace(/"/gu, '""') + '"';
}
function csvNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : '""';
}

/**
 * Read-only one-page CSV; no cost/sale prices, user/contact fields, account IDs
 * or tokens. Unknown/unverified measured fields remain empty, never zero.
 * Formula-style catalog text is quoted and prefixed with a literal apostrophe.
 * This is NOT a write/import format. No download or browser side-effect here.
 */
export function skuLogisticsReportCsv(report: LogisticsReportPage, readSession: SessionReader): string {
  requireSession(readSession, report.identity);
  const header = [
    'scope','observed_at','filter','page','per_page','server_matching_products','server_matching_variants','observed_row_count',
    'product_id','product_name','variant_id','sku','expected_version','inventory_unit','logistics_status','logistics_measured_at',
    'verified_weight_grams','verified_length_mm','verified_width_mm','verified_height_mm','verified_shipping_class',
    'packing_status','packing_measured_at','orientation','stacking','mixing','compatibility_group','factory_pack_units',
    'factory_pack_gross_grams','factory_pack_length_mm','factory_pack_width_mm','factory_pack_height_mm',
    'carton_units','carton_gross_grams','carton_length_mm','carton_width_mm','carton_height_mm','carton_contains_factory_packs',
  ];
  const lines = report.rows.map(row => {
    const m = row.measurements;
    const p = row.packing; const factory = p?.factoryPack; const carton = p?.carton; const h = p?.handling;
    return [
      csvText(report.scope),csvText(report.observedAt),csvText(report.filter),csvNumber(report.meta.page),csvNumber(report.meta.perPage),
      csvNumber(report.meta.total),csvNumber(report.serverSummary.matchingVariantCount),csvNumber(report.rows.length),
      csvText(row.productId),csvText(row.productName),csvText(row.variantId),csvText(row.sku),csvNumber(row.expectedVersion),csvText(row.inventoryUnit),
      csvText(row.logisticsStatus),csvText(row.logisticsMeasuredAt),csvNumber(m?.weightGrams),csvNumber(m?.lengthMm),csvNumber(m?.widthMm),
      csvNumber(m?.heightMm),csvText(m?.shippingClass),csvText(row.packingStatus),csvText(p?.measuredAt),csvText(h?.orientation),
      csvText(h?.stacking),csvText(h?.mixing),csvText(h?.compatibilityGroup),csvNumber(factory?.units),csvNumber(factory?.measurement?.grossGrams),
      csvNumber(factory?.measurement?.lengthMm),csvNumber(factory?.measurement?.widthMm),csvNumber(factory?.measurement?.heightMm),
      csvNumber(carton?.units),csvNumber(carton?.measurement?.grossGrams),csvNumber(carton?.measurement?.lengthMm),
      csvNumber(carton?.measurement?.widthMm),csvNumber(carton?.measurement?.heightMm),
      csvText(carton?.containsFactoryPacks == null ? null : carton.containsFactoryPacks ? 'TRUE' : 'FALSE'),
    ].join(',');
  });
  return String.fromCharCode(0xfeff) + [header.join(','), ...lines].join('\r\n') + '\r\n';
}

export type PreparedSkuLogisticsRow = {
  variantId: string; sku: string; expectedVersion: number;
  measurements: Measurements;
  requiresFreshReadAndManualAttestation: true;
};
export type OfflineSkuLogisticsPreparation = {
  mode: 'OFFLINE_REVIEW_ONLY'; mutationAvailable: false; rows: readonly PreparedSkuLogisticsRow[];
};
/**
 * Offline preparation only for selected, currently incomplete logistics rows.
 * Exactly complete operator-entered grams/mm/class; no null/zero, prior legacy
 * projection reuse, version defaults, status/price edits or verification flag.
 * This is not an API payload and must never be looped through updateVariant.
 * Future server bulk write requires explicit policy, per-row version, auth/MFA,
 * durable idempotency, atomicity (or explicit partial result) and audit.
 */
export function prepareSkuLogisticsOffline(report: LogisticsReportPage, readSession: SessionReader,
  candidateRows: unknown): OfflineSkuLogisticsPreparation {
  requireSession(readSession, report.identity, true);
  if (!Array.isArray(candidateRows) || candidateRows.length === 0 || candidateRows.length > SKU_REPORT_MAX_PREPARATION_ROWS)
    fail('INVALID_PREPARATION');
  const byId = new Map(report.rows.filter(row => row.logisticsStatus === 'UNVERIFIED').map(row => [row.variantId, row]));
  const seen = new Set<string>();
  const rows: PreparedSkuLogisticsRow[] = [];
  for (const value of candidateRows) {
    if (!exactRecord(value, ['variantId', 'expectedVersion', 'measurements']) || !identifier(value.variantId) ||
        seen.has(value.variantId) || !safeInt(value.expectedVersion, 0)) fail('INVALID_PREPARATION');
    const row = byId.get(value.variantId);
    if (!row) fail('INVALID_PREPARATION');
    if (row.expectedVersion !== value.expectedVersion) fail('STALE_VERSION');
    const measurements = validatedMeasurements(value.measurements);
    if (!measurements) fail('INVALID_PREPARATION');
    seen.add(value.variantId);
    rows.push({ variantId: row.variantId, sku: row.sku, expectedVersion: row.expectedVersion,
      measurements, requiresFreshReadAndManualAttestation: true });
  }
  requireSession(readSession, report.identity, true);
  return { mode: 'OFFLINE_REVIEW_ONLY', mutationAvailable: false, rows };
}
