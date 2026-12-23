import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/auth/token-store';
import { readAuthenticatedSkuLogisticsReportPage } from './shipping-logistics-report-reader';

const at = '2026-01-01T00:00:00.000Z';
const product = { id: 'p-1', name: 'نمونه', slug: 'sample', status: 'PUBLISHED', brandId: null, categoryId: null,
  createdAt: at, updatedAt: at, description: null, brand: null, category: null,
  variants: [{ id: 'v-1', sku: 'SKU', salePrice: { amount: '1000', currency: 'IRR' }, isActive: true,
    status: 'ACTIVE', version: 2, inventoryUnit: 'PIECE', createdAt: at, updatedAt: at,
    logistics: { lengthMm: null, widthMm: null, heightMm: null, shippingClass: null, measurementStatus: 'UNVERIFIED', measuredAt: null },
    packing: { factoryPack: null, carton: null, handling: null, measurementStatus: 'UNVERIFIED', measuredAt: null } }],
};
const data = { items: [product], meta: { page: 1, perPage: 20, total: 1, pages: 1 },
  logisticsSummary: { filter: 'MISSING_EITHER', matchingVariantCount: 1 } };
const readSession = () => ({ userId: 'fixture-staff', sessionId: 'fixture-session', permissions: ['catalog.read'] });
const query = { page: 1, perPage: 20, logisticsCompleteness: 'MISSING_EITHER' as const };
function json(value: unknown) { return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } }); }

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); setAccessToken(null); });

describe('actual catalog GET transport for inactive report', () => {
  it('uses the existing authenticated paginated list and detail route, only GET, no actual network', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://catalog-fixture.invalid');
    setAccessToken('synthetic-report-test-token');
    const request = vi.fn().mockResolvedValueOnce(json({ data })).mockResolvedValueOnce(json({ data: { product } }));
    vi.stubGlobal('fetch', request);
    const result = await readAuthenticatedSkuLogisticsReportPage(readSession, query);
    expect(result.rows).toHaveLength(1);
    expect(request.mock.calls.map(call => String(call[0]))).toEqual([
      'https://catalog-fixture.invalid/api/v1/catalog/admin/products?page=1&perPage=20&logisticsCompleteness=MISSING_EITHER',
      'https://catalog-fixture.invalid/api/v1/catalog/admin/products/p-1',
    ]);
    for (const [, options] of request.mock.calls) {
      expect(options.method).toBe('GET');
      expect(new Headers(options.headers).get('authorization')).toBe('Bearer synthetic-report-test-token');
      expect(options.body).toBeUndefined();
      expect(options.cache).toBe('no-store');
    }
  });

  it('drops the report if the underlying token-store session changes before detail fetch', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://catalog-fixture.invalid');
    setAccessToken('old-fixture-token');
    const request = vi.fn(async () => { setAccessToken('new-fixture-token'); return json({ data }); });
    vi.stubGlobal('fetch', request);
    await expect(readAuthenticatedSkuLogisticsReportPage(readSession, query)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
