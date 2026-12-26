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
