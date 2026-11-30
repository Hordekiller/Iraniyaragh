import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { SeoAuditQueryDto, SeoAuditIssue } from './seo-audit.dto';

type AuditItem = { id: string; name: string; slug: string; titleSource: 'manual' | 'automatic'; descriptionSource: 'manual' | 'automatic' };
type StandardIssue = Exclude<SeoAuditIssue, 'duplicate_title' | 'duplicate_description'>;
type Counts = Record<SeoAuditIssue, number | null>;
const emptyCounts = (): Counts => ({ automatic_title: 0, automatic_description: 0, missing_content: 0, missing_alt: 0, duplicate_title: null, duplicate_description: null });

/** On-demand database checks only. Every list is paginated; no catalog crawl or process is started. */
@Injectable()
export class SeoAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: SeoAuditQueryDto) {
    const { kind, issue, page, perPage } = query;
    if (issue === 'duplicate_title' || issue === 'duplicate_description') return this.duplicates(query);
    const search = query.search?.trim();
    const skip = (page - 1) * perPage;
    const mediaWithoutAlt: Prisma.ProductMediaWhereInput = { state: 'READY', kind: 'IMAGE', OR: [{ altText: null }, { altText: '' }] };
    const selected = { id: true, name: true, slug: true, seoTitle: true, seoDescription: true } as const;
    let total = 0;
    let items: AuditItem[] = [];
    let counts: Counts = emptyCounts();

    if (kind === 'products') {
      const base: Prisma.ProductWhereInput = { status: 'ACTIVE', variants: { some: { isActive: true, status: 'ACTIVE' } }, ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}) };
      const conditions: Record<StandardIssue, Prisma.ProductWhereInput> = {
        automatic_title: { OR: [{ seoTitle: null }, { seoTitle: '' }] },
        automatic_description: { OR: [{ seoDescription: null }, { seoDescription: '' }] },
        missing_content: { OR: [{ description: null }, { description: '' }] },
        missing_alt: { media: { some: mediaWithoutAlt } },
      };
      const where = { AND: [base, conditions[issue]] };
      const [rows, selectedCount, titleCount, descriptionCount, contentCount, altCount] = await Promise.all([
        this.prisma.product.findMany({ where, select: selected, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip, take: perPage }),
        this.prisma.product.count({ where }),
        this.prisma.product.count({ where: { AND: [base, conditions.automatic_title] } }),
        this.prisma.product.count({ where: { AND: [base, conditions.automatic_description] } }),
        this.prisma.product.count({ where: { AND: [base, conditions.missing_content] } }),
        this.prisma.product.count({ where: { AND: [base, conditions.missing_alt] } }),
      ]);
      total = selectedCount; counts = { ...emptyCounts(), automatic_title: titleCount, automatic_description: descriptionCount, missing_content: contentCount, missing_alt: altCount };
      items = rows.map(row => ({ id: row.id, name: row.name, slug: row.slug, titleSource: row.seoTitle ? 'manual' : 'automatic', descriptionSource: row.seoDescription ? 'manual' : 'automatic' }));
    } else if (kind === 'categories') {
      const base: Prisma.CategoryWhereInput = search ? { name: { contains: search, mode: 'insensitive' } } : {};
      const conditions: Record<StandardIssue, Prisma.CategoryWhereInput> = {
        automatic_title: { OR: [{ seoTitle: null }, { seoTitle: '' }] },
        automatic_description: { OR: [{ seoDescription: null }, { seoDescription: '' }] },
        missing_content: { OR: [{ seoBodyHtml: null }, { seoBodyHtml: '' }] },
        missing_alt: { imageAssetId: { not: null }, OR: [{ imageAlt: null }, { imageAlt: '' }] },
      };
      const where = { AND: [base, conditions[issue]] };
      const [rows, selectedCount, titleCount, descriptionCount, contentCount, altCount] = await Promise.all([
        this.prisma.category.findMany({ where, select: selected, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip, take: perPage }),
        this.prisma.category.count({ where }),
        this.prisma.category.count({ where: { AND: [base, conditions.automatic_title] } }),
        this.prisma.category.count({ where: { AND: [base, conditions.automatic_description] } }),
        this.prisma.category.count({ where: { AND: [base, conditions.missing_content] } }),
        this.prisma.category.count({ where: { AND: [base, conditions.missing_alt] } }),
      ]);
      total = selectedCount; counts = { ...emptyCounts(), automatic_title: titleCount, automatic_description: descriptionCount, missing_content: contentCount, missing_alt: altCount };
      items = rows.map(row => ({ id: row.id, name: row.name, slug: row.slug, titleSource: row.seoTitle ? 'manual' : 'automatic', descriptionSource: row.seoDescription ? 'manual' : 'automatic' }));
    } else if (kind === 'brands') {
      const base: Prisma.BrandWhereInput = search ? { name: { contains: search, mode: 'insensitive' } } : {};
      const conditions: Record<StandardIssue, Prisma.BrandWhereInput> = {
        automatic_title: { OR: [{ seoTitle: null }, { seoTitle: '' }] },
        automatic_description: { OR: [{ seoDescription: null }, { seoDescription: '' }] },
        missing_content: { OR: [{ seoIntro: null }, { seoIntro: '' }] },
        missing_alt: { imageAssetId: { not: null }, OR: [{ imageAlt: null }, { imageAlt: '' }] },
      };
      const where = { AND: [base, conditions[issue]] };
      const [rows, selectedCount, titleCount, descriptionCount, contentCount, altCount] = await Promise.all([
        this.prisma.brand.findMany({ where, select: selected, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip, take: perPage }),
        this.prisma.brand.count({ where }),
        this.prisma.brand.count({ where: { AND: [base, conditions.automatic_title] } }),
        this.prisma.brand.count({ where: { AND: [base, conditions.automatic_description] } }),
        this.prisma.brand.count({ where: { AND: [base, conditions.missing_content] } }),
        this.prisma.brand.count({ where: { AND: [base, conditions.missing_alt] } }),
      ]);
      total = selectedCount; counts = { ...emptyCounts(), automatic_title: titleCount, automatic_description: descriptionCount, missing_content: contentCount, missing_alt: altCount };
      items = rows.map(row => ({ id: row.id, name: row.name, slug: row.slug, titleSource: row.seoTitle ? 'manual' : 'automatic', descriptionSource: row.seoDescription ? 'manual' : 'automatic' }));
    } else {
      const base: Prisma.BlogPostWhereInput = { status: 'PUBLISHED', publishedAt: { lte: new Date() }, archivedAt: null, ...(search ? { title: { contains: search, mode: 'insensitive' } } : {}) };
      const conditions: Record<StandardIssue, Prisma.BlogPostWhereInput> = {
        automatic_title: { OR: [{ seoTitle: null }, { seoTitle: '' }] },
        automatic_description: { OR: [{ seoDescription: null }, { seoDescription: '' }] },
        missing_content: { bodyHtml: '' },
        missing_alt: { coverMediaId: { not: null }, OR: [{ coverAlt: null }, { coverAlt: '' }] },
      };
      const where = { AND: [base, conditions[issue]] };
      const [rows, selectedCount, titleCount, descriptionCount, contentCount, altCount] = await Promise.all([
        this.prisma.blogPost.findMany({ where, select: { id: true, title: true, slug: true, seoTitle: true, seoDescription: true }, orderBy: [{ title: 'asc' }, { id: 'asc' }], skip, take: perPage }),
        this.prisma.blogPost.count({ where }),
        this.prisma.blogPost.count({ where: { AND: [base, conditions.automatic_title] } }),
        this.prisma.blogPost.count({ where: { AND: [base, conditions.automatic_description] } }),
        this.prisma.blogPost.count({ where: { AND: [base, conditions.missing_content] } }),
        this.prisma.blogPost.count({ where: { AND: [base, conditions.missing_alt] } }),
      ]);
      total = selectedCount; counts = { ...emptyCounts(), automatic_title: titleCount, automatic_description: descriptionCount, missing_content: contentCount, missing_alt: altCount };
      items = rows.map(row => ({ id: row.id, name: row.title, slug: row.slug, titleSource: row.seoTitle ? 'manual' : 'automatic', descriptionSource: row.seoDescription ? 'manual' : 'automatic' }));
    }
    return { data: { kind, issue, items, counts, meta: { page, perPage, total, pages: Math.ceil(total / perPage) }, checkedAt: new Date().toISOString(), source: 'database' as const } };
  }

  private async duplicates(query: SeoAuditQueryDto) {
    const { kind, issue, page, perPage } = query;
    const table = kind === 'products' ? Prisma.sql`"Product" p` : kind === 'categories' ? Prisma.sql`"Category" p` : kind === 'brands' ? Prisma.sql`"Brand" p` : Prisma.sql`"BlogPost" p`;
    const name = kind === 'blog' ? Prisma.sql`p.title` : Prisma.sql`p.name`;
    const field = issue === 'duplicate_title' ? Prisma.sql`p."seoTitle"` : Prisma.sql`p."seoDescription"`;
    const scope = kind === 'products' ? Prisma.sql`AND p.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p.id AND v."isActive" AND v.status = 'ACTIVE')` : kind === 'blog' ? Prisma.sql`AND p.status = 'PUBLISHED' AND p."publishedAt" <= now() AND p."archivedAt" IS NULL` : Prisma.empty;
    const search = query.search?.trim();
    const searchSql = search ? Prisma.sql`AND ${name} ILIKE ${`%${search}%`}` : Prisma.empty;
    const normalized = Prisma.sql`lower(translate(regexp_replace(btrim(${field}), '[[:space:]]+', ' ', 'g'), 'يىك', 'ییک'))`;
    const cte = Prisma.sql`WITH duplicate_keys AS (
      SELECT ${normalized} AS key FROM ${table}
      WHERE ${field} IS NOT NULL AND btrim(${field}) <> '' ${scope}
      GROUP BY 1 HAVING count(*) > 1
    )`;
    const join = Prisma.sql`FROM ${table} JOIN duplicate_keys d ON d.key = ${normalized}
      WHERE ${field} IS NOT NULL AND btrim(${field}) <> '' ${scope} ${searchSql}`;
    const [rows, counts] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; name: string; slug: string; seoTitle: string | null; seoDescription: string | null }>>(Prisma.sql`${cte} SELECT p.id, ${name} AS name, p.slug, p."seoTitle", p."seoDescription" ${join} ORDER BY name, p.id LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`),
      this.prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`${cte} SELECT count(*)::bigint AS total ${join}`),
    ]);
    const total = Number(counts[0]?.total ?? 0);
    const items: AuditItem[] = rows.map(row => ({ id: row.id, name: row.name, slug: row.slug, titleSource: row.seoTitle ? 'manual' : 'automatic', descriptionSource: row.seoDescription ? 'manual' : 'automatic' }));
    const summary: Counts = { automatic_title: null, automatic_description: null, missing_content: null, missing_alt: null, duplicate_title: null, duplicate_description: null };
    summary[issue] = total;
    return { data: { kind, issue, items, counts: summary, meta: { page, perPage, total, pages: Math.ceil(total / perPage) }, checkedAt: new Date().toISOString(), source: 'database' as const } };
  }
}
