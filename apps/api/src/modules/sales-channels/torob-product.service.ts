import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { publicCatalogProductSql } from '../catalog/public-catalog-policy';
import { projectTorobProduct } from './torob-product-projection';
import { TOROB_ID, TOROB_PAGE_SIZE, type TorobProductRequest } from './torob-product-protocol';

type ProductRow = {
  id: string; productId: string; slug: string; title: string; priceRial: bigint; available: boolean;
  imageKey: string; createdAt: Date; updatedAt: Date;
};

function selector(request: TorobProductRequest) {
  if (request.kind === 'unique') return Prisma.sql`AND v.id IN (${Prisma.join(request.identifiers)})`;
  if (request.kind === 'cursor' && request.cursor) return Prisma.sql`AND v.id < ${request.cursor}`;
  if (request.kind !== 'url') return Prisma.empty;
  const clauses: Prisma.Sql[] = [];
  for (const raw of request.urls) {
    const url = new URL(raw);
    const match = /^\/products\/([^/]+)\/?$/u.exec(url.pathname);
    if (!match?.[1] || [...url.searchParams.keys()].some(key => key !== 'variant') ||
        url.searchParams.getAll('variant').length > 1) continue;
    try {
      const slug = decodeURIComponent(match[1]);
      const variant = url.searchParams.get('variant');
      if (!/^[\p{L}\p{N}-]{1,250}$/u.test(slug) || (variant !== null && !TOROB_ID.test(variant))) continue;
      if (variant !== null) {
        clauses.push(Prisma.sql`(v.id = ${variant} AND EXISTS (
          SELECT 1 FROM "ProductUrlKey" k WHERE k.key = ${slug} AND k."productId" = p.id
        ))`);
        continue;
      }
      // Match defaultCatalogVariant and public inventory before applying Torob's
      // stricter eligibility rules. Never substitute a different SKU.
      clauses.push(Prisma.sql`v.id = (
        SELECT choice.id FROM "ProductUrlKey" k
        JOIN "ProductVariant" choice ON choice."productId" = k."productId"
        LEFT JOIN "InventoryBalance" balance ON balance."variantId" = choice.id
        WHERE k.key = ${slug} AND choice.status = 'ACTIVE' AND choice."isActive"
        GROUP BY choice.id, choice."createdAt"
        ORDER BY (coalesce(sum(balance.available), 0) > 0) DESC, choice."createdAt", choice.id
        LIMIT 1
      )`);
    } catch { /* malformed URL cannot match any row */ }
  }
  return clauses.length ? Prisma.sql`AND (${Prisma.join(clauses, ' OR ')})` : Prisma.sql`AND FALSE`;
}

@Injectable()
export class TorobProductService {
  constructor(private readonly prisma: PrismaService) {}

  async products(request: TorobProductRequest, origin: string, mediaOrigin: string) {
    const page = request.kind === 'page' ? request.page : 1;
    const offset = (page - 1) * TOROB_PAGE_SIZE;
    let order = Prisma.sql`candidate.id DESC`;
    if (request.kind === 'page') {
      order = request.sort === 'date_updated_desc'
        ? Prisma.sql`candidate."updatedAt" DESC, candidate.id DESC`
        : Prisma.sql`candidate."createdAt" DESC, candidate.id DESC`;
    }
    const candidate = Prisma.sql`
      SELECT v.id, v."productId", p.slug, concat_ws(' - ', p.name, nullif(btrim(v.title), '')) AS title,
        v."salePrice" AS "priceRial", stock.available, image."objectKey" AS "imageKey", v."createdAt",
        greatest(v."updatedAt", p."updatedAt", image.updated, stock.updated) AS "updatedAt"
      FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId"
      JOIN LATERAL (
        SELECT coalesce(sum(b.available) FILTER (WHERE w."isActive" AND l."isActive"), 0) > 0 AS available,
          max(greatest(b."updatedAt", w."updatedAt", l."updatedAt")) AS updated
        FROM "InventoryBalance" b JOIN "Warehouse" w ON w.id = b."warehouseId"
        JOIN "WarehouseLocation" l ON l.id = b."locationId" AND l."warehouseId" = w.id
        WHERE b."variantId" = v.id
      ) stock ON TRUE
      JOIN LATERAL (
        SELECT r."objectKey", greatest(m."updatedAt", r."createdAt") AS updated
        FROM "ProductMedia" m JOIN "ProductMediaRendition" r ON r."mediaId" = m.id
        WHERE m."productId" = p.id AND m."assetScope" = 'PRODUCT' AND m.state = 'READY'
          AND m.kind = 'IMAGE' AND m.role = 'PRIMARY' AND m."altText" IS NOT NULL
          AND r.purpose IN ('DETAIL_SM', 'DETAIL_MD', 'DETAIL_LG') AND r.width >= 600 AND r.height >= 600
        ORDER BY m.position ASC, m.id ASC, r.width DESC, r.height DESC, r.id ASC LIMIT 1
      ) image ON TRUE
      WHERE p.status = 'ACTIVE' AND v.status = 'ACTIVE' AND v."isActive" AND v."inventoryUnit" = 'PIECE' AND ${publicCatalogProductSql('p', { alwaysExcludeFixtures: true })}
        AND (NOT stock.available OR (v."salePrice" BETWEEN 10 AND 90071992547409910 AND mod(v."salePrice",10) = 0))
        ${selector(request)}`;
    const take = request.kind === 'cursor' ? TOROB_PAGE_SIZE + 1 : TOROB_PAGE_SIZE;
    const { rows, total } = await this.prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<ProductRow[]>`SELECT * FROM (${candidate}) candidate ORDER BY ${order} LIMIT ${take} OFFSET ${offset}`;
      const counts = request.kind === 'cursor' ? null : await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM (${candidate}) candidate`;
      return { rows, total: counts ? Number(counts[0]?.total ?? 0n) : null };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const data = rows.slice(0, TOROB_PAGE_SIZE).map(row => {
      const mediaPath = row.imageKey.split('/').map(encodeURIComponent).join('/');
      const product = projectTorobProduct({
        productId: row.productId, variantId: row.id, slug: row.slug, title: Array.from(row.title).slice(0, 250).join(''),
        priceRial: row.priceRial, available: row.available, pricePublic: true, published: true,
        imageUrls: [mediaOrigin.replace(/\/$/u, '') + '/' + mediaPath],
        createdAt: row.createdAt, updatedAt: row.updatedAt,
      }, origin);
      // Do not return incomplete pages: an invalid stored projection needs reconciliation.
      if (!product) throw new Error('Public catalog projection is not representable for Torob.');
      return product;
    });
    return { api_version: 'torob_api_v3', products: data, total,
      max_pages: total === null ? null : Math.max(1, Math.ceil(total / TOROB_PAGE_SIZE)),
      ...(request.kind === 'cursor' ? { next_cursor: rows.length > TOROB_PAGE_SIZE ? rows[TOROB_PAGE_SIZE - 1]!.id : null }
        : { current_page: page }) };
  }
}
