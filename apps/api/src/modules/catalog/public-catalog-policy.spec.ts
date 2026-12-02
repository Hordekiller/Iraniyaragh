import { describe, expect, it } from 'vitest';
import { isolateDemoCatalog, publicBrandWhere, publicCategoryWhere, publicProductWhere } from './public-catalog-policy';

describe('demo catalog visibility boundary', () => {
  it('isolates production and test public projections while retaining staging demos', () => {
    expect(isolateDemoCatalog('production')).toBe(true);
    expect(isolateDemoCatalog('test')).toBe(true);
    expect(isolateDemoCatalog('staging')).toBe(false);
    expect(isolateDemoCatalog('development')).toBe(false);
  });
  it('matches explicit seed/import IDs rather than real brand names', () => {
    expect(publicProductWhere.NOT).toContainEqual({ id: { startsWith: 'seed_demo_' } });
    expect(publicProductWhere.NOT).toContainEqual({ slug: { startsWith: 'demo-v1-' } });
    expect(publicBrandWhere.NOT).toContainEqual({ id: 'seed_demo_brand' });
    expect(publicBrandWhere.NOT).toContainEqual({ slug: { startsWith: 'demo-v1-' } });
    expect(publicCategoryWhere).toMatchObject({ NOT: [{ id: 'seed_demo_category' }, { slug: { startsWith: 'demo-v1-' } }] });
    expect(publicBrandWhere.NOT).toContainEqual({ id: 'cmvajtlzy0002l1srlz814gmn' });
    expect(publicBrandWhere.NOT).toContainEqual({ slug: 'payment-acceptance' });
    expect(publicProductWhere.AND).toBeDefined();
  });
});
