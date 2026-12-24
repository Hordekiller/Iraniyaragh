import { describe, expect, it, vi } from 'vitest';
import type { ProductDetail, ProductVariant, AdminProductListResponse, LogisticsCompletenessFilter } from '@iranyaragh/contracts';
import { readSkuLogisticsReportPage, skuLogisticsReportCsv, prepareSkuLogisticsOffline } from './shipping-logistics-report';

const now = '2026-01-01T00:00:00.000Z';
const permissions = ['catalog.read', 'catalog.write'];
const session = () => ({ userId: 'staff-1', sessionId: 'session-1', permissions });
const net = { weightGrams: 20, lengthMm: 10, widthMm: 30, heightMm: 40, shippingClass: 'STANDARD' as const };
const unverified = (id = 'v-1'): ProductVariant => ({
  id, sku: '001', title: 'نمونه', salePrice: { amount: '999999', currency: 'IRR' }, weightGrams: 88,
  isActive: true, status: 'ACTIVE', inventoryUnit: 'PIECE', version: 4, createdAt: now, updatedAt: now,
  logistics: { lengthMm: 400, widthMm: 50, heightMm: 60, shippingClass: 'LONG', measurementStatus: 'UNVERIFIED', measuredAt: null },
  packing: { factoryPack: null, carton: null, handling: null, measurementStatus: 'UNVERIFIED', measuredAt: null },
});
const verifiedNet = (id: string, unit = 'PIECE'): ProductVariant => ({
  ...unverified(id), inventoryUnit: unit, weightGrams: net.weightGrams,
  logistics: { lengthMm: net.lengthMm, widthMm: net.widthMm, heightMm: net.heightMm, shippingClass: net.shippingClass,
    measurementStatus: 'VERIFIED', measuredAt: now },
});
const product = (variants: ProductVariant[], id = 'p-1', name = 'محصول نمونه'): ProductDetail => ({
  id, slug: 'sample', name, status: 'PUBLISHED', brandId: null, categoryId: null, createdAt: now, updatedAt: now,
  description: null, brand: null, category: null, variants, version: 2,
});
const listing = (items: ProductDetail[], filter: LogisticsCompletenessFilter = 'MISSING_EITHER', total = items.length,
  matching = total, page = 1, perPage = 20): AdminProductListResponse['data'] => ({
    items, meta: { page, perPage, total, pages: Math.ceil(total / perPage) },
    logisticsSummary: { filter, matchingVariantCount: matching },
});
const query = (filter: LogisticsCompletenessFilter = 'MISSING_EITHER') => ({ page: 1, perPage: 20, logisticsCompleteness: filter });
const readerFor = (products: ProductDetail[], filter: LogisticsCompletenessFilter = 'MISSING_EITHER', total = products.length, matching = total) => ({
  listProducts: vi.fn(async () => listing(products, filter, total, matching)),
  getProduct: vi.fn(async (id: string) => ({ product: products.find(row => row.id === id)! })),
});

describe('inactive bounded staff logistics page report', () => {
  it('fetches one selected server page and only its products; separates global counts and observed rows', async () => {
    const p1 = product([unverified(), { ...unverified('inactive'), isActive: false, status: 'INACTIVE' }, verifiedNet('not-piece', 'M2')]);
    const p2 = product([verifiedNet('missing-packing')], 'p-2');
    const products = [p1, p2];
    const reader = readerFor(products);
    reader.listProducts.mockResolvedValueOnce(listing(products, 'MISSING_EITHER', 22, 41, 2));
    const report = await readSkuLogisticsReportPage(reader, session, { ...query(), page: 2 });
    expect(reader.listProducts).toHaveBeenCalledTimes(1);
    expect(reader.listProducts).toHaveBeenCalledWith({ ...query(), page: 2 }, undefined);
    expect(reader.getProduct.mock.calls.map(([id]) => id)).toEqual(['p-1', 'p-2']);
    expect(report.scope).toBe('OBSERVED_PAGE_NON_ATOMIC');
    expect(report.meta.total).toBe(22);
    expect(report.serverSummary.matchingVariantCount).toBe(41);
    expect(report.rows.map(row => row.variantId)).toEqual(['v-1', 'missing-packing']);
    expect(report.rows[0].measurements).toBeNull(); // Never use prior unverified projected mm/weight.
    expect(report.rows[1].measurements).toEqual(net);
  });

  it('applies packing only to PIECE and does not confuse attested handling with complete factory evidence', async () => {
    const handlingVerified = { ...verifiedNet('handled'), packing: {
      factoryPack: { units: 10, measurement: null }, carton: null, handling: {
        orientation: 'FIXED' as const, stacking: 'SINGLE_LAYER_ONLY' as const, mixing: 'DEDICATED' as const, compatibilityGroup: null,
      }, measurementStatus: 'VERIFIED' as const, measuredAt: now,
    } };
    const p = product([verifiedNet('needs-packing'), verifiedNet('non-piece', 'M2'), handlingVerified]);
    const report = await readSkuLogisticsReportPage(readerFor([p], 'MISSING_PACKING'), session, query('MISSING_PACKING'));
    expect(report.rows.map(row => row.variantId)).toEqual(['needs-packing']);
    expect(report.rows[0].packingStatus).toBe('UNVERIFIED');
    const nonPiece = product([{ ...unverified('non-piece-missing'), inventoryUnit: 'M2' }]);
    const nonPieceReport = await readSkuLogisticsReportPage(readerFor([nonPiece], 'MISSING_LOGISTICS'), session, query('MISSING_LOGISTICS'));
    expect(nonPieceReport.rows[0].packingStatus).toBe('NOT_APPLICABLE');
  });

  it('does not read on forbidden/canceled/overlarge requests and stops between GETs if identity changes', async () => {
    const reader = readerFor([product([unverified()])]);
    await expect(readSkuLogisticsReportPage(reader, () => ({ ...session(), permissions: [] }), query())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(readSkuLogisticsReportPage(reader, session, { ...query(), perPage: 21 })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    const abort = new AbortController(); abort.abort();
    await expect(readSkuLogisticsReportPage(reader, session, query(), abort.signal)).rejects.toMatchObject({ code: 'ABORTED' });
    expect(reader.listProducts).not.toHaveBeenCalled();
    let reads = 0;
    await expect(readSkuLogisticsReportPage(reader, () => ({ ...session(), sessionId: ++reads > 2 ? 'new-session' : 'session-1' }), query()))
      .rejects.toMatchObject({ code: 'STALE_SESSION' });
    expect(reader.getProduct).not.toHaveBeenCalled();
  });

  it('fails the whole page on count, identity, projection, duplicate, version or matching drift', async () => {
    const p = product([unverified()]);
    const invalid = readerFor([p]); invalid.listProducts.mockResolvedValueOnce(listing([p], 'MISSING_EITHER', 10, 9));
    await expect(readSkuLogisticsReportPage(invalid, session, query())).rejects.toMatchObject({ code: 'INVALID_OR_CHANGED_PAGE' });
    for (const changed of [product([unverified()], 'another'), product([unverified(), unverified()]),
      product([{ ...unverified(), version: undefined }]), product([{ ...unverified(), logistics: undefined }]),
      product([{ ...unverified(), inventoryUnit: undefined }]), product([verifiedNet('no-longer-matching', 'M2')])]) {
      const reader = readerFor([p]); reader.getProduct.mockResolvedValueOnce({ product: changed });
      await expect(readSkuLogisticsReportPage(reader, session, query())).rejects.toMatchObject({ code: 'INVALID_OR_CHANGED_PAGE' });
    }
    const tooMany = product(Array.from({ length: 501 }, (_, i) => unverified('v-' + i)));
    await expect(readSkuLogisticsReportPage(readerFor([tooMany]), session, query())).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  it('quotes spreadsheet text, neutralizes formulas and exports no prices or inferred dimensions', async () => {
    const p = product([{ ...unverified(), sku: ' \t=HYPERLINK("https://example.test")' }], 'p-1', '=SUM(1,2)');
    const report = await readSkuLogisticsReportPage(readerFor([p]), session, query());
    const csv = skuLogisticsReportCsv(report, session);
    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain('"\'  =HYPERLINK(""https://example.test"")"');
    expect(csv).not.toContain('999999');
    expect(csv).not.toContain(',400,50,60,');
    expect(csv).not.toContain('staff-1');
    expect(csv).not.toContain('session-1');
    expect(csv).toContain('OBSERVED_PAGE_NON_ATOMIC');
    const controls = String.fromCharCode(0, 31, 127);
    const controlProduct = product([unverified()], 'p-1', 'یراق' + controls + '🔧');
    const controlReport = await readSkuLogisticsReportPage(readerFor([controlProduct]), session, query());
    const controlCsv = skuLogisticsReportCsv(controlReport, session);
    expect(controlCsv).toContain(`"'یراق   🔧"`);
    for (const control of controls) expect(controlCsv).not.toContain(control);
    expect(() => skuLogisticsReportCsv(report, () => ({ ...session(), sessionId: 'new' }))).toThrow('STALE_SESSION');
  });
});

describe('offline SKU logistics preparation only', () => {
  it('preserves exact versions and complete explicit dimensions but never emits verification or write API input', async () => {
    const report = await readSkuLogisticsReportPage(readerFor([product([unverified()])]), session, query());
    const prepared = prepareSkuLogisticsOffline(report, session, [{ variantId: 'v-1', expectedVersion: 4, measurements: net }]);
    expect(prepared).toEqual({ mode: 'OFFLINE_REVIEW_ONLY', mutationAvailable: false, rows: [{
      variantId: 'v-1', sku: '001', expectedVersion: 4, measurements: net, requiresFreshReadAndManualAttestation: true,
    }] });
    expect(prepared.rows[0]).not.toHaveProperty('verifyLogistics');
  });

  it('rejects stale, foreign, duplicate, unknown, incomplete or injected fields and read-only users', async () => {
    const report = await readSkuLogisticsReportPage(readerFor([product([unverified(), verifiedNet('already-measured')])], 'MISSING_EITHER', 1, 2), session, query());
    const valid = { variantId: 'v-1', expectedVersion: 4, measurements: net };
    expect(() => prepareSkuLogisticsOffline(report, session, [{ ...valid, expectedVersion: 3 }])).toThrow('STALE_VERSION');
    for (const rows of [[], [valid, valid], [{ ...valid, variantId: 'foreign' }], [{ ...valid, variantId: 'already-measured' }],
      [{ ...valid, verifyLogistics: true }], [{ ...valid, expectedVersion: undefined }],
      [{ ...valid, measurements: { ...net, weightGrams: 0 } }], [{ ...valid, measurements: { ...net, lengthMm: 1.5 } }],
      [{ ...valid, measurements: { ...net, heightMm: 2_147_483_648 } }],
      [{ ...valid, measurements: { ...net, widthMm: '20' } }], [{ ...valid, measurements: { ...net, shippingClass: 'UNKNOWN' } }],
      [{ ...valid, measurements: { ...net, barcode: 'x' } }]]) {
      expect(() => prepareSkuLogisticsOffline(report, session, rows)).toThrow('INVALID_PREPARATION');
    }
    expect(() => prepareSkuLogisticsOffline(report, () => ({ ...session(), permissions: ['catalog.read'] }), [valid])).toThrow('FORBIDDEN');
    expect(() => prepareSkuLogisticsOffline(report, () => ({ ...session(), sessionId: 'changed' }), [valid])).toThrow('STALE_SESSION');
  });
});

it('passes every supported filter and rejects malformed filters before any requests',async()=>{
 const reader=readerFor([product([unverified()])]);
 const requested={...query(),search:'hinge',brandId:'brand-1',categoryId:'category-1',status:'PUBLISHED' as const,sortBy:'name' as const,sortDir:'asc' as const};
 await readSkuLogisticsReportPage(reader,session,requested);
 expect(reader.listProducts).toHaveBeenCalledWith(requested,undefined);
 reader.listProducts.mockClear();
 const invalid:unknown[]=[{page:0},{page:10001},{logisticsCompleteness:'unknown'},{search:7},{search:'x'.repeat(201)},{brandId:'../bad'},{categoryId:'bad/route'},{status:'unknown'},{sortBy:'price'},{sortDir:'sideways'}];
 for(const fields of invalid){
   await expect(readSkuLogisticsReportPage(reader,session,{...query(),...(fields as object)} as Parameters<typeof readSkuLogisticsReportPage>[2])).rejects.toMatchObject({code:'INVALID_QUERY'});
 }
 expect(reader.listProducts).not.toHaveBeenCalled();
});
