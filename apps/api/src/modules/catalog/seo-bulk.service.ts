import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Parser } from 'htmlparser2';
import { productMetaDescription } from '@iranyaragh/seo-metadata';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { getRequestId } from '../../common/request-context';
import { CatalogIdempotencyService } from './catalog-idempotency.service';
import type { SeoBulkApplyDto, SeoBulkPreviewDto } from './seo-bulk.dto';

type Candidate = { id: string; name: string; slug: string; seoTitle: string | null; seoDescription: string | null; version: number | null; updatedAt: string; brandName?: string | null; description?: string | null };
type Proposal = Candidate & { nextTitle: string | null; nextDescription: string | null; changedFields: Array<'seoTitle' | 'seoDescription'> };

function shortText(text: string, max: number): string {
  const value = text.replace(/\s+/gu, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max * 0.8))).trimEnd()}…`;
}

function plainText(html: string | null | undefined): string {
  const parts: string[] = [];
  let hidden = 0;
  const parser = new Parser({
    onopentag(name) { if (['script', 'style', 'template'].includes(name)) hidden++; if (!hidden) parts.push(' '); },
    ontext(value) { if (!hidden) parts.push(value); },
    onclosetag(name) { if (['script', 'style', 'template'].includes(name) && hidden) hidden--; if (!hidden) parts.push(' '); },
  }, { decodeEntities: true });
  parser.end(html ?? '');
  return parts.join('').replace(/\s+/gu, ' ').trim();
}

function metadataParagraph(html: string | null | undefined): string {
  const paragraphs: string[] = [];
  let depth = 0;
  let hidden = 0;
  let current = '';
  const parser = new Parser({
    onopentag(name) {
      if (['script', 'style', 'template'].includes(name)) hidden++;
      if (name === 'p' && !hidden) {
        depth++;
        if (depth === 1) current = '';
      }
    },
    ontext(value) {
      if (depth && !hidden) current += value;
    },
    onclosetag(name) {
      if (name === 'p' && depth && !hidden) {
        depth--;
        if (!depth) paragraphs.push(current.replace(/\s+/gu, ' ').trim());
      }
      if (['script', 'style', 'template'].includes(name) && hidden) hidden--;
    },
  }, { decodeEntities: true });
  parser.end(html ?? '');
  return paragraphs.find(value => /[.!؟]$/u.test(value)) ?? paragraphs[0] ?? plainText(html);
}

/** A bounded, explicit two-step editorial command. No crawler or worker is involved. */
@Injectable()
export class SeoBulkService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditLogService, private readonly idempotency: CatalogIdempotencyService) {}

  private validate(input: SeoBulkPreviewDto) {
    if (input.ids.length < 1 || input.ids.length > 25 || input.fields.length < 1 || input.fields.length > 2 || new Set(input.ids).size !== input.ids.length || new Set(input.fields).size !== input.fields.length) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Bulk selection must contain 1-25 unique IDs and 1-2 unique fields.' });
  }

  private async candidates(db: PrismaService | Prisma.TransactionClient, input: SeoBulkPreviewDto): Promise<Candidate[]> {
    const ids = [...input.ids].sort((left, right) => left.localeCompare(right));
    let rows: Candidate[];
    if (input.kind === 'products') {
      const products = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, slug: true, description: true, seoTitle: true, seoDescription: true, version: true, updatedAt: true, brand: { select: { name: true } } }, orderBy: { id: 'asc' }, take: 25 });
      rows = products.map(row => ({ id: row.id, name: row.name, slug: row.slug, description: row.description, seoTitle: row.seoTitle, seoDescription: row.seoDescription, version: row.version, updatedAt: row.updatedAt.toISOString(), brandName: row.brand?.name }));
    } else if (input.kind === 'categories') {
      const categories = await db.category.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, slug: true, seoTitle: true, seoDescription: true, updatedAt: true }, orderBy: { id: 'asc' }, take: 25 });
      rows = categories.map(row => ({ ...row, version: null, updatedAt: row.updatedAt.toISOString() }));
    } else {
      const brands = await db.brand.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, slug: true, seoTitle: true, seoDescription: true, updatedAt: true }, orderBy: { id: 'asc' }, take: 25 });
      rows = brands.map(row => ({ ...row, version: null, updatedAt: row.updatedAt.toISOString() }));
    }
    if (rows.length !== ids.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'One or more selected catalog entities no longer exist.' });
    return rows;
  }

  private proposal(row: Candidate, input: SeoBulkPreviewDto): Proposal {
    const title = row.name.trim().length <= 70 ? row.name.trim() : null;
    const context = input.kind === 'products'
      ? productMetaDescription({ name: row.name, descriptionText: metadataParagraph(row.description), brandName: row.brandName })
      : `محصولات ${row.name} را در ایرانی یراق بررسی کنید؛ مشخصات و قیمت کالاهای منتشرشده را ببینید.`;
    const description = input.kind === 'products' ? context : shortText(context, 160);
    const nextTitle = input.fields.includes('seoTitle') ? input.mode === 'reset' ? null : row.seoTitle || title : row.seoTitle;
    const nextDescription = input.fields.includes('seoDescription') ? input.mode === 'reset' ? null : row.seoDescription || description : row.seoDescription;
    const changedFields: Proposal['changedFields'] = [];
    if (nextTitle !== row.seoTitle) changedFields.push('seoTitle');
    if (nextDescription !== row.seoDescription) changedFields.push('seoDescription');
    return { ...row, nextTitle, nextDescription, changedFields };
  }

  private async build(db: PrismaService | Prisma.TransactionClient, input: SeoBulkPreviewDto) {
    this.validate(input);
    const proposals = (await this.candidates(db, input)).map(row => this.proposal(row, input));
    const digest = createHash('sha256').update(JSON.stringify({ kind: input.kind, mode: input.mode, fields: [...input.fields].sort((left, right) => left.localeCompare(right)), proposals })).digest('hex');
    return { kind: input.kind, mode: input.mode, fields: input.fields, proposals, previewDigest: digest, changedCount: proposals.filter(row => row.changedFields.length > 0).length };
  }

  async preview(input: SeoBulkPreviewDto) { return { data: await this.build(this.prisma, input) }; }

  async apply(actorId: string, key: string, input: SeoBulkApplyDto) {
    return this.idempotency.run({
      actorId, scope: 'catalog.seo.bulk', key, payload: input,
      execute: async tx => {
        const preview = await this.build(tx, input);
        if (preview.previewDigest !== input.previewDigest) throw new ConflictException({ code: 'STALE_PREVIEW', message: 'The SEO preview is stale. Review the proposed changes again.' });
        if (preview.changedCount === 0) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'The selected records already have the requested metadata.' });
        for (const row of preview.proposals) {
          if (!row.changedFields.length) continue;
          const data = { ...(row.changedFields.includes('seoTitle') ? { seoTitle: row.nextTitle } : {}), ...(row.changedFields.includes('seoDescription') ? { seoDescription: row.nextDescription } : {}) };
          const changed = input.kind === 'products'
            ? await tx.product.updateMany({ where: { id: row.id, version: row.version! }, data: { ...data, version: { increment: 1 } } })
            : input.kind === 'categories'
              ? await tx.category.updateMany({ where: { id: row.id, updatedAt: new Date(row.updatedAt) }, data })
              : await tx.brand.updateMany({ where: { id: row.id, updatedAt: new Date(row.updatedAt) }, data });
          if (changed.count !== 1) throw new ConflictException({ code: 'STALE_PREVIEW', message: 'A selected entity changed during the bulk operation.' });
        }
        await this.audit.record({ actorId, action: 'catalog.seo.bulk_applied', entityType: 'SeoBulk', entityId: preview.previewDigest, requestId: getRequestId(), after: { kind: input.kind, mode: input.mode, changedCount: preview.changedCount, fields: input.fields } }, tx);
        return { response: { data: { appliedCount: preview.changedCount, previewDigest: preview.previewDigest } }, resourceType: 'SeoBulk', resourceId: preview.previewDigest };
      },
    });
  }
}
