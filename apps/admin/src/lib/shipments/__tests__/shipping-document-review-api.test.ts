import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/auth/token-store';
import { shippingDocumentReviewApi, type DocumentReviewInput } from '../shipping-document-review-api';

describe('private shipping documentary review adapter', () => {
  afterEach(()=>{ vi.unstubAllGlobals(); setAccessToken(null); });
  it('reads current alias and only records exact measurement revision with independent decision body', async () => {
    setAccessToken('staff-token');
    const f=vi.fn(async()=>({ok:true,status:200,text:async()=>JSON.stringify({data:{review:{id:'r1'},evidence:{revision:3}}})}) as Response);
    vi.stubGlobal('fetch',f);
    await shippingDocumentReviewApi.current('ord/1');
    const input:DocumentReviewInput={expectedReviewRevision:null,decision:'REJECTED',carrierReceiptIdentifier:null,reviewReference:null,documentsInspected:false,nonOverlappingCostsConfirmed:false,documentedZeroConfirmed:false,reason:'missing docs'};
    await expect(shippingDocumentReviewApi.record('ord/1',3,input,'idem')).resolves.toEqual({id:'r1'});
    const calls=f.mock.calls as unknown as [string,RequestInit][];
    expect(calls.map(c=>c[0])).toEqual(['current','3'].map(revision=>`http://localhost:4000/api/v1/orders/admin/ord%2F1/shipping-measurements/${revision}/document-review`));
    expect(calls[0][1].body).toBeUndefined();
    expect(calls[1][1].method).toBe('POST');
    expect(calls[1][1].headers).toEqual(expect.objectContaining({Authorization:'Bearer staff-token','Idempotency-Key':'idem'}));
    expect(JSON.parse(calls[1][1].body as string)).toEqual(input);
  });
});
