import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/auth/token-store';
import { shippingTariffsApi, type TariffDraftInput } from './shipping-tariffs-api';
describe('staff tariff HTTP adapter', () => {
  afterEach(() => { vi.unstubAllGlobals(); setAccessToken(null); });
  it('uses exact private reference, complete cursor, and idempotent draft post', async () => {
    setAccessToken('staff-token');
    const body = { data: { tariff: { id: 't1' }, reference: { methodCode: 'post' }, items: [], nextCursor: null } };
    const f = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as Response);
    vi.stubGlobal('fetch', f);
    await shippingTariffsApi.list('post', null);
    await shippingTariffsApi.list('post', { afterPackageCode: 'box', afterOriginProvinceId: 'p1', afterOriginCityId: 'c1' });
    await shippingTariffsApi.detail('t/1');
    await shippingTariffsApi.reference({ methodCode: 'post', packageCode: 'box', originProvinceId: 'p1', originCityId: 'c1' });
    const input = { methodCode: 'post', expectedRevision: null } as TariffDraftInput;
    await shippingTariffsApi.draft(input, 'idem');
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(c=>c[0])).toEqual(['?methodCode=post&limit=20', '?methodCode=post&limit=20&afterPackageCode=box&afterOriginProvinceId=p1&afterOriginCityId=c1', '/t%2F1', '/reference?methodCode=post&packageCode=box&originProvinceId=p1&originCityId=c1', '/draft'].map(suffix=>'http://localhost:4000/api/v1/settings/admin/shipping-tariffs'+suffix));
    expect(calls[4][1].headers).toEqual(expect.objectContaining({ Authorization: 'Bearer staff-token', 'Idempotency-Key': 'idem' }));
    expect(calls[4][1].method).toBe('POST');
    expect(JSON.parse(calls[4][1].body as string)).toEqual(input);
  });
});
