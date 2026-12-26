import { describe, expect, it, vi } from 'vitest';
import { createShoppingDiscovery } from './shopping-discovery';

function fixture() {
  const searchPublicProducts = vi.fn(async () => ({
    data: {
      items: [
        { id: 'p1', slug: 'hinge', name: 'لولا', status: 'PUBLISHED', startingPrice: { amount: '100' }, stockStatus: 'IN_STOCK' },
        { id: 'p2', slug: 'private', name: 'Private', status: 'DRAFT' },
        { id: 'p1', slug: 'hinge', name: 'لولا', status: 'PUBLISHED' },
      ],
      degraded: false,
    },
  }));
  return { catalog: { searchPublicProducts } as never, searchPublicProducts };
}

const enabled = { allowDeterministicTextRetrieval: true };

describe('internal shopping discovery boundary', () => {
  it('defaults off, even if untrusted input attempts to enable it', async () => {
    const { catalog, searchPublicProducts } = fixture();
    expect(await createShoppingDiscovery(catalog).discover({ kind: 'text', query: 'لولا', enabled: true }))
      .toEqual({ kind: 'unavailable', reason: 'DISABLED' });
    expect(await createShoppingDiscovery(catalog, { allowDeterministicTextRetrieval: false }).discover({ kind: 'text', query: 'لولا' }))
      .toEqual({ kind: 'unavailable', reason: 'DISABLED' });
    expect(searchPublicProducts).not.toHaveBeenCalled();
  });

  it('does not accept images or external URLs and never calls catalog retrieval for image intent', async () => {
    const { catalog, searchPublicProducts } = fixture();
    const port = createShoppingDiscovery(catalog, enabled);
    expect(await port.discover({ kind: 'image' })).toEqual({ kind: 'unavailable', reason: 'IMAGE_NOT_CONFIGURED' });
    for (const input of [
      { kind: 'image', url: 'https://example.invalid/private.jpg' },
      { kind: 'image', bytes: [1, 2, 3] },
      { kind: 'text', query: 'لولا', customerId: 'x' },
      { kind: 'text', query: 'لولا', upload: 'file' },
      { kind: 'text', query: 'لولا', enabled: true },
    ]) expect(await port.discover(input)).toEqual({ kind: 'unavailable', reason: 'INVALID_INPUT' });
    expect(searchPublicProducts).not.toHaveBeenCalled();
  });

  it('rejects invalid, oversized or control-character requests before retrieval', async () => {
    const { catalog, searchPublicProducts } = fixture();
    const port = createShoppingDiscovery(catalog, enabled);
    for (const input of [
      null, 'لولا', [], {}, { kind: 'text', query: 12 }, { kind: 'text', query: 'a' },
      { kind: 'text', query: '!!' }, { kind: 'text', query: 'a'.repeat(151) },
      { kind: 'text', query: 'a b c d e f g h i' }, { kind: 'text', query: 'ab\\u0000cd'.replace('\\u0000', String.fromCharCode(0)) },
    ]) expect(await port.discover(input)).toEqual({ kind: 'unavailable', reason: 'INVALID_INPUT' });
    expect(searchPublicProducts).not.toHaveBeenCalled();
  });

  it('rejects contact and URL-like text, raw control characters and padded oversized text', async () => {
    const { catalog, searchPublicProducts } = fixture();
    const port = createShoppingDiscovery(catalog, enabled);
    for (const query of [
      'لولا https://example.invalid/private.jpg', 'www.example.invalid',
      'example.invalid/private.jpg', 'data:image/png;base64,AAAA', 'file:/private.jpg',
      'user@example.invalid', 'لولا 09123456789', 'لولا ۰۹۱۲۳۴۵۶۷۸۹',
      '+98 (912) 345-6789', '\nلولا', 'لولا\r', ' '.repeat(151) + 'لولا',
      '0912\u200c3456789', '۰۹۱۲\u200f۳۴۵۶۷۸۹', '۰۹۱۲−۳۴۵−۶۷۸۹',
      'user＠example．invalid', 'h\u200cttps://example.invalid',
    ]) {
      expect(await port.discover({ kind: 'text', query })).toEqual({ kind: 'unavailable', reason: 'INVALID_INPUT' });
    }
    expect(searchPublicProducts).not.toHaveBeenCalled();
  });

  it('keeps ordinary numeric product sizes and short SKU searches available', async () => {
    const { catalog, searchPublicProducts } = fixture();
    const port = createShoppingDiscovery(catalog, enabled);
    for (const query of ['ریل ۵۰ سانت', 'لولا 165', 'ELKA-1016', 'مته 3.5', 'پایه\u200c کابینت']) {
      expect(await port.discover({ kind: 'text', query })).toMatchObject({ kind: 'catalog' });
      expect(searchPublicProducts).toHaveBeenLastCalledWith({ search: query, page: 1, perPage: 8, sortBy: 'relevance' });
    }
  });

  it('uses the existing bounded Persian catalog search and returns only public cited identity', async () => {
    const { catalog, searchPublicProducts } = fixture();
    const result = await createShoppingDiscovery(catalog, enabled).discover({ kind: 'text', query: '  لولا  ' });
    expect(searchPublicProducts).toHaveBeenCalledWith({ search: 'لولا', page: 1, perPage: 8, sortBy: 'relevance' });
    expect(result).toEqual({ kind: 'catalog', candidates: [{ productId: 'p1', slug: 'hinge', name: 'لولا' }], degraded: false });
  });

  it('does not fabricate results on an empty, degraded or failed search', async () => {
    const { catalog, searchPublicProducts } = fixture();
    searchPublicProducts.mockResolvedValueOnce({ data: { items: [], degraded: true } });
    const port = createShoppingDiscovery(catalog, enabled);
    expect(await port.discover({ kind: 'text', query: 'لولا' })).toEqual({ kind: 'catalog', candidates: [], degraded: true });
    searchPublicProducts.mockRejectedValueOnce(new Error('internal details'));
    expect(await port.discover({ kind: 'text', query: 'لولا' })).toEqual({ kind: 'unavailable', reason: 'SEARCH_UNAVAILABLE' });
  });
});
