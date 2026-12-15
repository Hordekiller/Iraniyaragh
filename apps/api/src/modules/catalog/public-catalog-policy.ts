import { Prisma } from '@prisma/client';

/** Identifiers owned by the guarded development/staging seed and import manifest. */
// Demo environments need their labelled sample catalog; production and isolated
// tests must never expose it through customer discovery.
// API validates NODE_ENV; production image sets it to production and the staging
// compose file derives it from APP_ENVIRONMENT. Fail closed for unknown values.
export const isolateDemoCatalog = (environment = process.env.NODE_ENV) => environment !== 'development' && environment !== 'staging';

// Verified production payment-acceptance fixture. Preserve the row and its history;
// only remove it from public projections. Do not infer demo status from a name.
const paymentAcceptanceBrandId = 'cmvajtlzy0002l1srlz814gmn';
const paymentAcceptanceBrandSlug = 'payment-acceptance';
const paymentAcceptanceProductId = 'cmvajtm53000dl1sraeuji1qr';
const paymentAcceptanceProductSlug = 'payment-acceptance-10000-toman';
const publicBrandFilter: Prisma.BrandWhereInput = { NOT: [{ id: 'seed_demo_brand' }, { id: paymentAcceptanceBrandId }, { slug: { startsWith: 'demo-v1-' } }, { slug: paymentAcceptanceBrandSlug }] };
const publicCategoryFilter: Prisma.CategoryWhereInput = { NOT: [{ id: 'seed_demo_category' }, { slug: { startsWith: 'demo-v1-' } }] };

export const publicProductWhere: Prisma.ProductWhereInput = isolateDemoCatalog() ? {
  NOT: [{ id: { startsWith: 'seed_demo_' } }, { slug: { startsWith: 'demo-v1-' } }, { id: paymentAcceptanceProductId }, { slug: paymentAcceptanceProductSlug }],
  AND: [{ OR: [{ brandId: null }, { brand: { is: publicBrandFilter } }] }, { OR: [{ categoryId: null }, { category: { is: publicCategoryFilter } }] }],
} : {};

export const publicCatalogProductSql = (alias: 'p' | 'product' = 'p', options?: { alwaysExcludeFixtures?: boolean }) => {
  if (!options?.alwaysExcludeFixtures && !isolateDemoCatalog()) return Prisma.sql`TRUE`;
  // `alias` is a closed internal union, never request input.
  const p = Prisma.raw(alias);
  return Prisma.sql`
    left(${p}.id, 10) <> 'seed_demo_'
    AND left(${p}.slug, 8) <> 'demo-v1-'
    AND ${p}.id <> ${paymentAcceptanceProductId}
    AND ${p}.slug <> ${paymentAcceptanceProductSlug}
    AND (${p}."brandId" IS NULL OR EXISTS (
      SELECT 1 FROM "Brand" b WHERE b.id=${p}."brandId"
        AND b.id <> 'seed_demo_brand' AND b.id <> ${paymentAcceptanceBrandId}
        AND left(b.slug, 8) <> 'demo-v1-' AND b.slug <> ${paymentAcceptanceBrandSlug}
    ))
    AND (${p}."categoryId" IS NULL OR EXISTS (
      SELECT 1 FROM "Category" c WHERE c.id=${p}."categoryId"
        AND c.id <> 'seed_demo_category' AND left(c.slug, 8) <> 'demo-v1-'
    ))`;
};

export const publicCatalogCategorySql = (alias: 'c' | 'selected' = 'c') => !isolateDemoCatalog() ? Prisma.sql`TRUE` : alias === 'c'
  ? Prisma.sql`left(c.id, 10) <> 'seed_demo_' AND left(c.slug, 8) <> 'demo-v1-'`
  : Prisma.sql`left(id, 10) <> 'seed_demo_' AND left(slug, 8) <> 'demo-v1-'`;

export const publicBrandWhere: Prisma.BrandWhereInput = isolateDemoCatalog() ? {
  ...publicBrandFilter,
} : {};
export const publicCategoryWhere: Prisma.CategoryWhereInput = isolateDemoCatalog() ? {
  ...publicCategoryFilter,
} : {};
