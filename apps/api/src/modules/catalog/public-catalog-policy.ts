import { Prisma } from '@prisma/client';

/** Identifiers owned by the guarded development/staging seed and import manifest. */
// Demo environments need their labelled sample catalog; production and isolated
// tests must never expose it through customer discovery.
export const isolateDemoCatalog = (environment = process.env.NODE_ENV) => environment !== 'development' && environment !== 'staging';

export const publicProductWhere: Prisma.ProductWhereInput = isolateDemoCatalog() ? {
  NOT: [{ id: { startsWith: 'seed_demo_' } }, { slug: { startsWith: 'demo-v1-' } }],
} : {};

export const publicCatalogProductSql = (alias: 'p' | 'product' = 'p') => !isolateDemoCatalog() ? Prisma.sql`TRUE` : alias === 'p'
  ? Prisma.sql`left(p.id, 10) <> 'seed_demo_' AND left(p.slug, 8) <> 'demo-v1-'`
  : Prisma.sql`left(product.id, 10) <> 'seed_demo_' AND left(product.slug, 8) <> 'demo-v1-'`;

export const publicCatalogCategorySql = (alias: 'c' | 'selected' = 'c') => !isolateDemoCatalog() ? Prisma.sql`TRUE` : alias === 'c'
  ? Prisma.sql`left(c.id, 10) <> 'seed_demo_' AND left(c.slug, 8) <> 'demo-v1-'`
  : Prisma.sql`left(id, 10) <> 'seed_demo_' AND left(slug, 8) <> 'demo-v1-'`;

export const publicBrandWhere: Prisma.BrandWhereInput = isolateDemoCatalog() ? {
  NOT: [{ id: 'seed_demo_brand' }, { slug: { startsWith: 'demo-v1-' } }],
} : {};
export const publicCategoryWhere: Prisma.CategoryWhereInput = isolateDemoCatalog() ? {
  NOT: [{ id: 'seed_demo_category' }, { slug: { startsWith: 'demo-v1-' } }],
} : {};
