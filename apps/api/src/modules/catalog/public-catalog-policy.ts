import { Prisma } from '@prisma/client';

/** Identifiers owned by the guarded development/staging seed and import manifest. */
export const publicProductWhere: Prisma.ProductWhereInput = {
  NOT: [{ id: { startsWith: 'seed_demo_' } }, { slug: { startsWith: 'demo-v1-' } }],
};

export const publicCatalogProductSql = (alias: 'p' | 'product' = 'p') => alias === 'p'
  ? Prisma.sql`left(p.id, 10) <> 'seed_demo_' AND left(p.slug, 8) <> 'demo-v1-'`
  : Prisma.sql`left(product.id, 10) <> 'seed_demo_' AND left(product.slug, 8) <> 'demo-v1-'`;

export const publicBrandWhere: Prisma.BrandWhereInput = {
  NOT: [{ id: 'seed_demo_brand' }, { slug: { startsWith: 'demo-v1-' } }],
};
export const publicCategoryWhere: Prisma.CategoryWhereInput = {
  NOT: [{ id: 'seed_demo_category' }, { slug: { startsWith: 'demo-v1-' } }],
};
