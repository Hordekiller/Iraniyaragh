import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/auth/token-store';
import { shippingMeasurementsApi, type MeasurementInput } from '../shipping-measurements-api';

describe('shipping measurement staff HTTP adapter', () => {
  afterEach(() => { vi.unstubAllGlobals(); setAccessToken(null); });
  it('uses the exact private per-order route, bounded cursor, and exact idempotent POST body', async () => {
    setAccessToken('staff-token');
    const data = { data: { measurement: { id: 'm1' }, items: [], nextBeforeRevision: null } };
    const fetcher = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(data) }) as Response);
    vi.stubGlobal('fetch', fetcher);
    await shippingMeasurementsApi.list('order/1', null);
    await shippingMeasurementsApi.list('order/1', 2);
    await expect(shippingMeasurementsApi.detail('order/1', 2)).resolves.toEqual({ id: 'm1' });
    const input: MeasurementInput = { expectedRevision: null, shipmentId: null, fulfillmentId: 'f1', goodsWeightGrams: 250,
      packagingWeightGrams: 20, grossWeightGrams: 270, outerLengthMm: 10, outerWidthMm: 20, outerHeightMm: 30,
      measuredAt: '2025-01-01T10:00:00.000Z', weighingReference: 'w1', carrier: null, carrierCost: null, packagingCost: null, reason: 'weighed' };
    await expect(shippingMeasurementsApi.record('order/1', input, 'idem')).resolves.toEqual({ id: 'm1' });
    const calls = fetcher.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(c => c[0])).toEqual(['', '?beforeRevision=2', '/2', ''].map(suffix => 'http://localhost:4000/api/v1/orders/admin/order%2F1/shipping-measurements' + suffix));
    expect(calls[3][1].headers).toEqual(expect.objectContaining({ Authorization: 'Bearer staff-token', 'Idempotency-Key': 'idem' }));
    expect(calls[3][1].method).toBe('POST');
    expect(JSON.parse(calls[3][1].body as string)).toEqual(input);
  });
});
