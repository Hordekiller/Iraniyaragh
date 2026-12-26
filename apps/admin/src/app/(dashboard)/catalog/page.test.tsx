import { describe, expect, it, vi } from 'vitest';
import CatalogPage from './page';
vi.mock('@/components/catalog/ProductsView', () => ({ ProductsView: () => null }));
describe('catalog route evidence filter forwarding', () => {
  it('passes the staff filter alongside existing search params', async () => {
    const page = await CatalogPage({ searchParams: Promise.resolve({ logisticsCompleteness: 'MISSING_PACKING', page: '2', search: 'قفل' }) });
    expect(page.props.initialQuery).toMatchObject({ logisticsCompleteness: 'MISSING_PACKING', page: '2', search: 'قفل' });
  });
  it('ignores repeated array values at the URL boundary', async () => {
    const page = await CatalogPage({ searchParams: Promise.resolve({ logisticsCompleteness: ['MISSING_PACKING','MISSING_LOGISTICS'] }) });
    expect(page.props.initialQuery.logisticsCompleteness).toBeUndefined();
  });
});
