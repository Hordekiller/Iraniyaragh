import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/auth/token-store';
import { listReceiptEvidence } from '../receipt-evidence-api';

const scope = { warehouseId: 'warehouse-1', variantId: 'variant-1', from: '2026-01-01T00:00:00.000Z', toExclusive: '2026-01-02T00:00:00.000Z' };
describe('receipt evidence API adapter', () => {
  afterEach(() => { vi.unstubAllGlobals(); setAccessToken(null); });
  it('sends an authenticated read with canonical scope and excludes unset location', async () => {
    setAccessToken('staff-token');
    const data = { valuationEnabled: false, source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE', scope: { ...scope, locationId: null },
      offset: 0, limit: 50, hasMore: false, recordedPageCount: 0, evidenceRequiredPageCount: 0, items: [] };
    const fetcher = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ data }) }) as Response);
    vi.stubGlobal('fetch', fetcher);
    expect(await listReceiptEvidence({ ...scope, locationId: '', offset: 0, limit: 50 }, new AbortController().signal)).toEqual(data);
    await listReceiptEvidence({ ...scope, locationId: undefined });
    const calls = fetcher.mock.calls as unknown as [string, RequestInit][];
    const first = new URL(calls[0][0]);
    expect(first.pathname).toBe('/api/v1/inventory/receipt-cost-evidence');
    expect(Object.fromEntries(first.searchParams)).toEqual({ ...scope, offset: '0', limit: '50' });
    expect(calls[0][1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer staff-token' } });
    expect(new URL(calls[1][0]).searchParams.has('locationId')).toBe(false);
  });
});
