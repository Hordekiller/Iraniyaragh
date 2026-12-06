import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type ProductReview, type ProductReviewSource, type ProductReviewStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import type {
  AdminReviewCreate, AdminReviewEdit, AdminReviewVerification, ReviewHistoryResponse, ReviewProductOption, AdminReviewList, AdminReviewSummary, OwnReview, PublicReview, PublicReviewList, ReviewEligibility, ReviewInput, ReviewModerationRequest,
  ReviewReplyRequest, ReviewSort, ReviewSummary,
} from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { publicProductWhere } from '../catalog/public-catalog-policy';
import { publicAuthorName, REVIEW_PAGE_SIZE, validateDisplayName, validateNote, validateOfflineReference, validateReply, validateReviewInput } from './reviews.validation';

import { verifiedPurchase, verifiedReviewIds } from './review-purchase-proof';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Tx = Prisma.TransactionClient;
const PUBLIC_PRODUCT = { ...publicProductWhere, status: 'ACTIVE' } satisfies Prisma.ProductWhereInput;
const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 8000, maxWait: 3000 } as const;
const iso = (date: Date | null) => date?.toISOString() ?? null;
const fullName = (u: { firstName: string | null; lastName: string | null } | null) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || null : null);

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Unknown review.' });
const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'The review changed; reload before saving.' });

/** Allowed moderation edges. A reviewer can always correct a decision except re-approving what is already live. */
export const MODERATION: Record<ReviewModerationRequest['action'], { from: ProductReviewStatus[]; to: ProductReviewStatus }> = {
  approve: { from: ['DRAFT', 'PENDING', 'REJECTED', 'HIDDEN'], to: 'APPROVED' },
  reject: { from: ['DRAFT', 'PENDING'], to: 'REJECTED' },
  hide: { from: ['APPROVED'], to: 'HIDDEN' },
};

type AdminRow = ProductReview & {
  product: { name: string; slug: string };
  customer: { firstName: string | null; lastName: string | null; mobile: string; userId: string | null } | null;
  createdBy: { firstName: string | null; lastName: string | null } | null;
  moderatedBy: { firstName: string | null; lastName: string | null } | null;
  staffRepliedBy: { firstName: string | null; lastName: string | null } | null;
};
const adminInclude = {
  product: { select: { name: true, slug: true } },
  customer: { select: { firstName: true, lastName: true, mobile: true, userId: true } },
  createdBy: { select: { firstName: true, lastName: true } },
  moderatedBy: { select: { firstName: true, lastName: true } },
  staffRepliedBy: { select: { firstName: true, lastName: true } },
} satisfies Prisma.ProductReviewInclude;

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  // ── Public ────────────────────────────────────────────────────────────────

  private async productIdBySlug(slug: string): Promise<string> {
    const product = await this.prisma.product.findFirst({ where: { slug, ...PUBLIC_PRODUCT }, select: { id: true } });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Unknown product.' });
    return product.id;
  }

  async summary(productId: string, db: Pick<Tx, 'productReview'> = this.prisma): Promise<ReviewSummary> {
    const groups = await db.productReview.groupBy({ by: ['rating'], where: { productId, status: 'APPROVED', product: PUBLIC_PRODUCT }, _count: { _all: true } });
    return summarize(groups.map(g => [Number(g.rating), g._count._all]));
  }

  /** Aggregates for many products at once (listing cards, discovery); products without reviews are absent. */
  async summaries(productIds: string[]): Promise<Map<string, ReviewSummary>> {
    if (!productIds.length) return new Map();
    const groups = await this.prisma.productReview.groupBy({ by: ['productId', 'rating'], where: { productId: { in: productIds }, status: 'APPROVED', product: PUBLIC_PRODUCT }, _count: { _all: true } });
    const byProduct = new Map<string, Array<[number, number]>>();
    for (const g of groups) {
      const rows = byProduct.get(g.productId) ?? [];
      rows.push([Number(g.rating), g._count._all]);
      byProduct.set(g.productId, rows);
    }
    return new Map([...byProduct].map(([id, rows]) => [id, summarize(rows)]));
  }

  /** Card-level aggregates for a page of products; ids are opaque catalog ids, unknown ones are simply absent. */
  async summaryItems(productIds: string[]): Promise<Array<{ productId: string; average: number; count: number }>> {
    const map = await this.summaries(productIds);
    return [...map].filter(([, value]) => value.count > 0 && value.average !== null).map(([productId, value]) => ({ productId, average: value.average!, count: value.count }));
  }

  async listPublic(slug: string, page: number, sort: ReviewSort): Promise<PublicReviewList> {
    const productId = await this.productIdBySlug(slug);
    const where: Prisma.ProductReviewWhereInput = { productId, status: 'APPROVED' };
    const orderBy: Prisma.ProductReviewOrderByWithRelationInput[] = sort === 'highest' ? [{ rating: 'desc' }, { publishedAt: 'desc' }, { id: 'desc' }]
      : sort === 'lowest' ? [{ rating: 'asc' }, { publishedAt: 'desc' }, { id: 'desc' }] : [{ publishedAt: 'desc' }, { id: 'desc' }];
    return this.prisma.$transaction(async tx => {
      const [summary, rows] = await Promise.all([
        this.summary(productId, tx),
        tx.productReview.findMany({ where: { ...where, product: PUBLIC_PRODUCT }, orderBy, skip: (page - 1) * REVIEW_PAGE_SIZE, take: REVIEW_PAGE_SIZE, include: { customer: { select: { firstName: true, lastName: true } } } }),
      ]);
      const verified = await verifiedReviewIds(tx, rows);
      return { summary, items: rows.map(row => this.publicReview(row, verified.has(row.id))), meta: { page, pages: Math.max(1, Math.ceil(summary.count / REVIEW_PAGE_SIZE)), total: summary.count, perPage: REVIEW_PAGE_SIZE } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private publicReview(row: ProductReview & { customer: { firstName: string | null; lastName: string | null } | null }, verified: boolean): PublicReview {
    return {
      id: row.id, rating: Number(row.rating), title: row.title, body: row.body,
      authorName: row.displayName ?? publicAuthorName(row.customer?.firstName ?? null, row.customer?.lastName ?? null),
      verifiedPurchase: verified, publishedAt: row.publishedAt!.toISOString(), staffReply: row.staffReply, staffRepliedAt: iso(row.staffRepliedAt),
    };
  }

  /** In-app notice written inside the command transaction; `dedupKey` makes a replay a no-op. Never carries review text. */
  private async notifyCustomer(tx: Tx, userId: string | null, kind: string, title: string, body: string, slug: string, dedupKey: string): Promise<void> {
    if (!userId) return;
    const href = `/products/${encodeURIComponent(slug)}#reviews`;
    await tx.inAppNotification.createMany({ data: [{ userId, audience: 'CUSTOMER', kind, title, body, href: href.length <= 200 ? href : null, dedupKey }], skipDuplicates: true });
  }

  private async notifyModerators(tx: Tx, reviewId: string, version: number, title: string, body: string): Promise<void> {
    const now = new Date();
    const users = await tx.user.findMany({
      where: {
        status: 'ACTIVE', deletedAt: null,
        roleAssignments: { some: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], role: { isActive: true, permissions: { some: { revokedAt: null, permission: { key: 'reviews.moderate', isActive: true } } } } } },
      },
      select: { id: true },
    });
    if (!users.length) return;
    await tx.inAppNotification.createMany({
      data: users.map(user => ({ userId: user.id, audience: 'STAFF' as const, kind: 'REVIEW_PENDING', title, body, href: '/reviews', dedupKey: `review:${reviewId}:${version}:staff` })),
      skipDuplicates: true,
    });
  }

  // ── Customer ──────────────────────────────────────────────────────────────

  private async activeCustomer(userId: string): Promise<string> {
    const customer = await this.prisma.customer.findUnique({ where: { userId }, select: { id: true, status: true } });
    if (!customer || customer.status !== 'ACTIVE') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'An active customer account is required.' });
    return customer.id;
  }

  /** Most recent DELIVERED order of this customer that contains the product; the proof of purchase. */
  private async deliveredOrderId(db: Pick<Tx, 'order'>, customerId: string, productId: string): Promise<string | null> {
    const order = await db.order.findFirst({
      where: { customerId, fulfillment: { is: { status: 'DELIVERED' } }, items: { some: { variant: { productId } } } },
      orderBy: { createdAt: 'desc' }, select: { id: true },
    });
    return order?.id ?? null;
  }

  private own(row: ProductReview): OwnReview {
    return { id: row.id, rating: Number(row.rating), title: row.title, body: row.body, status: row.status, version: row.version, moderationNote: row.status === 'PENDING' || row.status === 'APPROVED' ? null : row.moderationNote, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  }

  async eligibility(userId: string, slug: string): Promise<ReviewEligibility> {
    const productId = await this.productIdBySlug(slug);
    const customerId = await this.activeCustomer(userId);
    const existing = await this.prisma.productReview.findUnique({ where: { productId_customerId: { productId, customerId } } });
    if (existing) return { canReview: false, reason: 'ALREADY_REVIEWED', review: this.own(existing) };
    const purchased = await this.deliveredOrderId(this.prisma, customerId, productId);
    return purchased ? { canReview: true, reason: 'ELIGIBLE', review: null } : { canReview: false, reason: 'NOT_PURCHASED', review: null };
  }

  /** Runs `work` once per (actor, key); a replay with the same payload returns the stored response. */
  private async command<T>(actorId: string, key: string, payload: unknown, work: (tx: Tx) => Promise<T>): Promise<T> {
    const keyHash = digest(key);
    const payloadHash = digest(JSON.stringify(payload));
    try {
      return await this.prisma.$transaction(async tx => {
        const replay = await tx.productReviewCommand.findUnique({ where: { actorId_keyHash: { actorId, keyHash } } });
        if (replay) {
          if (replay.payloadHash !== payloadHash) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This retry key belongs to a different review change.' });
          return replay.response as unknown as T;
        }
        const result = await work(tx);
        await tx.productReviewCommand.create({ data: { actorId, keyHash, payloadHash, response: result as unknown as Prisma.InputJsonObject } });
        return result;
      }, SERIALIZABLE);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034') throw new ConflictException({ code: 'CONCURRENT_UPDATE', message: 'The review changed at the same time; retry.' });
        if (error.code === 'P2002') {
          const target = JSON.stringify(error.meta?.target ?? '');
          if (target.includes('keyHash')) {
            // Same actor and key raced: an identical payload is a safe replay, a different one is a conflict.
            const winner = await this.prisma.productReviewCommand.findUnique({ where: { actorId_keyHash: { actorId, keyHash } } });
            if (winner && winner.payloadHash === payloadHash) return winner.response as unknown as T;
            if (winner) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This retry key belongs to a different review change.' });
            throw new ConflictException({ code: 'CONCURRENT_UPDATE', message: 'The review changed at the same time; retry.' });
          }
          if (target.includes('productId') && target.includes('customerId')) throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'You have already reviewed this product.' });
        }
      }
      throw error;
    }
  }

  async create(userId: string, requestId: string, slug: string, raw: ReviewInput, key: string): Promise<OwnReview> {
    const input = validateReviewInput(raw);
    const customerId = await this.activeCustomer(userId);
    return this.command(userId, key, { op: 'create', slug, input }, async tx => {
      const product = await tx.product.findFirst({ where: { slug, ...PUBLIC_PRODUCT }, select: { id: true } });
      if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Unknown product.' });
      if (await tx.productReview.findUnique({ where: { productId_customerId: { productId: product.id, customerId } }, select: { id: true } })) {
        throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'You have already reviewed this product.' });
      }
      const orderId = await this.deliveredOrderId(tx, customerId, product.id);
      if (!orderId) throw new ForbiddenException({ code: 'REVIEW_NOT_ELIGIBLE', message: 'Only customers with a delivered order of this product can review it.' });
      const row = await tx.productReview.create({ data: { productId: product.id, customerId, orderId, ...input, source: 'CUSTOMER_ONLINE', createdById: userId } });
      await this.notifyModerators(tx, row.id, row.version, 'نظر جدید منتظر بررسی', 'یک نظر مشتری برای بررسی و انتشار ثبت شد');
      await this.audit.record({ actorId: userId, requestId, action: 'review.created', entityType: 'product_review', entityId: row.id, after: { productId: product.id, rating: Number(row.rating), status: row.status } }, tx);
      return this.own(row);
    });
  }

  /** Editing returns the review to moderation and drops the reply that answered the old text. */
  async updateOwn(userId: string, requestId: string, reviewId: string, expectedVersion: number, raw: ReviewInput, key: string): Promise<OwnReview> {
    const input = validateReviewInput(raw);
    const customerId = await this.activeCustomer(userId);
    return this.command(userId, key, { op: 'update', reviewId, expectedVersion, input }, async tx => {
      const current = await tx.productReview.findFirst({ where: { id: reviewId, customerId, source: { not: 'ADMIN_ENTERED_OFFLINE' } } });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw stale();
      if (current.status === 'HIDDEN') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'A hidden review can only be restored by the store team.' });
      const row = await tx.productReview.update({
        where: { id: reviewId },
        data: { ...input, status: 'PENDING', version: { increment: 1 }, staffReply: null, staffRepliedAt: null, staffRepliedById: null, moderationNote: null, moderatedAt: null, moderatedById: null },
      });
      await this.notifyModerators(tx, row.id, row.version, 'نظر ویرایش‌شده منتظر بررسی', 'مشتری نظر خود را ویرایش کرد و دوباره منتظر بررسی است');
      await this.audit.record({ actorId: userId, requestId, action: 'review.edited', entityType: 'product_review', entityId: row.id, before: { status: current.status, rating: Number(current.rating), version: current.version }, after: { status: row.status, rating: Number(row.rating), version: row.version } }, tx);
      return this.own(row);
    });
  }

  // ── Staff ─────────────────────────────────────────────────────────────────

  private admin(row: AdminRow, verified: boolean): AdminReviewSummary {
    return {
      id: row.id, productId: row.productId, productName: row.product.name, productSlug: row.product.slug,
      customerName: row.displayName ?? fullName(row.customer) ?? row.customer?.mobile ?? '—', rating: Number(row.rating), title: row.title, body: row.body, status: row.status, version: row.version,
      moderationNote: row.moderationNote, moderatedByName: fullName(row.moderatedBy), moderatedAt: iso(row.moderatedAt),
      staffReply: row.staffReply, staffRepliedByName: fullName(row.staffRepliedBy), staffRepliedAt: iso(row.staffRepliedAt),
      source: row.source, verifiedPurchase: verified, offlineReference: row.offlineReference, createdByName: fullName(row.createdBy),
      orderId: row.orderId, publishedAt: iso(row.publishedAt), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listAdmin(query: AdminReviewFilters): Promise<AdminReviewList> {
    const where: Prisma.ProductReviewWhereInput = {
      status: query.status, productId: query.productId, customerId: query.customerId, rating: query.rating, source: query.source,
      createdAt: query.from || query.to ? { gte: query.from, lt: query.to } : undefined,
      ...(query.q ? { OR: [
        { body: { contains: query.q, mode: 'insensitive' } },
        { title: { contains: query.q, mode: 'insensitive' } },
        { displayName: { contains: query.q, mode: 'insensitive' } },
        { customer: { is: { OR: [{ firstName: { contains: query.q, mode: 'insensitive' } }, { lastName: { contains: query.q, mode: 'insensitive' } }] } } },
        { product: { name: { contains: query.q, mode: 'insensitive' } } },
      ] } : {}),
    };
    return this.prisma.$transaction(async tx => {
      const skip = (query.page - 1) * REVIEW_PAGE_SIZE;
      const pending = await tx.productReview.count({ where: { status: 'PENDING' } });
      const [total, rows] = query.verified === undefined
        ? await Promise.all([
          tx.productReview.count({ where }),
          tx.productReview.findMany({ where, include: adminInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: REVIEW_PAGE_SIZE }),
        ])
        : await this.filteredByVerification(tx, query, query.verified, skip);
      const verified = await verifiedReviewIds(tx, rows);
      return { items: rows.map(row => this.admin(row, verified.has(row.id))), pending, meta: { page: query.page, pages: Math.max(1, Math.ceil(total / REVIEW_PAGE_SIZE)), total, perPage: REVIEW_PAGE_SIZE } };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private async filteredByVerification(tx: Tx, query: AdminReviewFilters, verified: boolean, skip: number): Promise<[number, AdminRow[]]> {
    const conditions = [Prisma.sql`(${verifiedPurchase}) = ${verified}`];
    if (query.status) conditions.push(Prisma.sql`review."status" = ${query.status}::"ProductReviewStatus"`);
    if (query.source) conditions.push(Prisma.sql`review."source" = ${query.source}::"ProductReviewSource"`);
    if (query.rating) conditions.push(Prisma.sql`review."rating" = ${query.rating}::numeric`);
    if (query.productId) conditions.push(Prisma.sql`review."productId" = ${query.productId}`);
    if (query.customerId) conditions.push(Prisma.sql`review."customerId" = ${query.customerId}`);
    if (query.from) conditions.push(Prisma.sql`review."createdAt" >= ${query.from}`);
    if (query.to) conditions.push(Prisma.sql`review."createdAt" < ${query.to}`);
    if (query.q) {
      const pattern = `%${query.q}%`;
      conditions.push(Prisma.sql`(review."title" ILIKE ${pattern} OR review."body" ILIKE ${pattern}
        OR review."displayName" ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM "Customer" AS customer WHERE customer."id" = review."customerId"
          AND (customer."firstName" ILIKE ${pattern} OR customer."lastName" ILIKE ${pattern}))
        OR EXISTS (SELECT 1 FROM "Product" AS product WHERE product."id" = review."productId" AND product."name" ILIKE ${pattern}))`);
    }
    const filtered = Prisma.sql`FROM "ProductReview" AS review WHERE ${Prisma.join(conditions, ' AND ')}`;
    const [[{ total }], ids] = await Promise.all([
      tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total ${filtered}`,
      tx.$queryRaw<{ id: string }[]>`SELECT review."id" ${filtered} ORDER BY review."createdAt" DESC, review."id" DESC LIMIT ${REVIEW_PAGE_SIZE} OFFSET ${skip}`,
    ]);
    const rows = await tx.productReview.findMany({ where: { id: { in: ids.map(row => row.id) } }, include: adminInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    return [Number(total), rows];
  }

  async getAdmin(id: string): Promise<AdminReviewSummary> {
    const row = await this.prisma.productReview.findUnique({ where: { id }, include: adminInclude });
    if (!row) throw notFound();
    return this.adminWithProof(this.prisma, row);
  }

  private async adminWithProof(db: Pick<Tx, '$queryRaw'>, row: AdminRow): Promise<AdminReviewSummary> {
    return this.admin(row, (await verifiedReviewIds(db, [row])).has(row.id));
  }

  async productOptions(q: string): Promise<ReviewProductOption[]> {
    if (!q) return [];
    const text = { contains: q, mode: 'insensitive' as const };
    const rows = await this.prisma.product.findMany({
      where: { OR: [{ id: q }, { name: text }, { variants: { some: { sku: text } } }] },
      select: { id: true, name: true, variants: { where: { sku: text }, select: { sku: true }, orderBy: { sku: 'asc' }, take: 1 } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 20,
    });
    return rows.map(row => ({ id: row.id, name: row.name, sku: row.variants[0]?.sku ?? '' }));
  }

  async history(id: string, page: number): Promise<ReviewHistoryResponse['data']> {
    if (!(await this.prisma.productReview.findUnique({ where: { id }, select: { id: true } }))) throw notFound();
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType: 'product_review', entityId: id },
      select: { id: true, action: true, createdAt: true, actor: { select: { firstName: true, lastName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * REVIEW_PAGE_SIZE, take: REVIEW_PAGE_SIZE + 1,
    });
    return { items: rows.slice(0, REVIEW_PAGE_SIZE).map(row => ({ id: row.id, action: row.action, createdAt: row.createdAt.toISOString(), actorName: fullName(row.actor) })), hasMore: rows.length > REVIEW_PAGE_SIZE };
  }

  async createAdmin(actorId: string, requestId: string, raw: AdminReviewCreate, key: string): Promise<AdminReviewSummary> {
    const input = validateReviewInput(raw, true);
    const displayName = validateDisplayName(raw.displayName);
    const { productId, draft } = raw;
    return this.command(actorId, key, { op: 'createAdmin', productId, draft: Boolean(draft), displayName, input }, async tx => {
      const product = await tx.product.findUnique({ where: { id: productId }, select: { id: true } });
      if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Unknown product.' });
      const existing = await tx.productReview.findFirst({
        where: { productId, source: 'ADMIN_ENTERED_OFFLINE', displayName, body: input.body },
        select: { id: true },
      });
      if (existing) throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'This feedback is already recorded for the product.' });
      const row = await tx.productReview.create({
        data: { ...input, productId, displayName, source: 'ADMIN_ENTERED_OFFLINE', createdById: actorId, status: draft ? 'DRAFT' : 'PENDING' },
        include: adminInclude,
      });
      await this.audit.record({ actorId, requestId, action: 'review.admin_created', entityType: 'product_review', entityId: row.id, after: { productId, source: row.source, status: row.status, rating: Number(row.rating) } }, tx);
      return this.admin(row, false);
    });
  }

  async editAdmin(actorId: string, requestId: string, id: string, raw: AdminReviewEdit, key: string): Promise<AdminReviewSummary> {
    const input = validateReviewInput(raw, true);
    const displayName = validateDisplayName(raw.displayName);
    return this.changeAdminEntry(actorId, requestId, id, raw.expectedVersion, key, { op: 'admin_edited', displayName, input }, current => ({
      ...input, displayName,
      ...(current.status === 'APPROVED' || current.status === 'REJECTED' ? { status: 'PENDING', moderatedAt: null, moderatedById: null, moderationNote: null } : {}),
      staffReply: null, staffRepliedAt: null, staffRepliedById: null,
      // A new author needs a fresh evidence check.
      ...(displayName !== current.displayName ? { offlineVerifiedAt: null, offlineReference: null } : {}),
    }));
  }

  async verifyAdmin(actorId: string, requestId: string, id: string, raw: AdminReviewVerification, key: string): Promise<AdminReviewSummary> {
    const offlineReference = validateOfflineReference(raw.offlineReference);
    const verified = raw.verified === true;
    if (verified && !offlineReference) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Purchase evidence is required.' });
    return this.changeAdminEntry(actorId, requestId, id, raw.expectedVersion, key, { op: 'purchase_verification_changed', offlineReference, verified }, () => ({
      offlineReference, offlineVerifiedAt: verified ? new Date() : null,
    }));
  }

  private async changeAdminEntry(
    actorId: string, requestId: string, id: string, expectedVersion: number, key: string,
    payload: { op: string } & Record<string, unknown>, change: (current: ProductReview) => Prisma.ProductReviewUncheckedUpdateInput,
  ): Promise<AdminReviewSummary> {
    return this.command(actorId, key, { id, expectedVersion, ...payload }, async tx => {
      const current = await tx.productReview.findUnique({ where: { id } });
      if (!current) throw notFound();
      if (current.version !== expectedVersion) throw stale();
      if (current.source !== 'ADMIN_ENTERED_OFFLINE') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only staff-entered feedback can be changed by staff.' });
      const row = await tx.productReview.update({ where: { id }, data: { ...change(current), version: { increment: 1 } }, include: adminInclude });
      const facts = (review: ProductReview) => ({ rating: Number(review.rating), status: review.status, version: review.version, verifiedPurchase: Boolean(review.offlineVerifiedAt) });
      await this.audit.record({ actorId, requestId, action: `review.${payload.op}`, entityType: 'product_review', entityId: id, before: facts(current), after: facts(row) }, tx);
      return this.admin(row, Boolean(row.offlineVerifiedAt));
    });
  }

  async moderate(actorId: string, requestId: string, id: string, request: ReviewModerationRequest, key: string): Promise<AdminReviewSummary> {
    const edge = MODERATION[request.action];
    if (!edge) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Unknown moderation action.' });
    const note = validateNote(request.note, request.action !== 'approve');
    return this.command(actorId, key, { op: 'moderate', id, request: { ...request, note } }, async tx => {
      const current = await tx.productReview.findUnique({ where: { id } });
      if (!current) throw notFound();
      if (current.version !== request.expectedVersion) throw stale();
      if (!edge.from.includes(current.status)) throw new ConflictException({ code: 'INVALID_TRANSITION', message: `A ${current.status} review cannot be ${request.action}d.` });
      const now = new Date();
      const row = await tx.productReview.update({
        where: { id },
        data: {
          status: edge.to, version: { increment: 1 }, moderationNote: note, moderatedById: actorId, moderatedAt: now,
          ...(edge.to === 'APPROVED' ? { publishedAt: current.publishedAt ?? now } : {}),
          // A reply to a review that is no longer public must not linger.
          ...(edge.to !== 'APPROVED' ? { staffReply: null, staffRepliedAt: null, staffRepliedById: null } : {}),
        },
        include: adminInclude,
      });
      const copy = {
        approve: ['REVIEW_APPROVED', 'نظر شما منتشر شد', 'نظر شما برای این کالا تأیید و در سایت منتشر شد'],
        reject: ['REVIEW_REJECTED', 'نظر شما منتشر نشد', note ? `نظر شما منتشر نشد: ${note}` : 'نظر شما منتشر نشد'],
        hide: ['REVIEW_HIDDEN', 'نظر شما از نمایش خارج شد', note ? `نظر شما از نمایش خارج شد: ${note}` : 'نظر شما از نمایش خارج شد'],
      }[request.action] as [string, string, string];
      await this.notifyCustomer(tx, row.customer?.userId ?? null, copy[0], copy[1], copy[2].slice(0, 400), row.product.slug, `review:${id}:${row.version}:customer`);
      await this.audit.record({ actorId, requestId, action: `review.${request.action}`, entityType: 'product_review', entityId: id, before: { status: current.status, version: current.version }, after: { status: row.status, version: row.version }, metadata: { hasNote: Boolean(note) } }, tx);
      return this.adminWithProof(tx, row);
    });
  }

  async reply(actorId: string, requestId: string, id: string, request: ReviewReplyRequest, key: string): Promise<AdminReviewSummary> {
    const reply = validateReply(request.reply);
    return this.command(actorId, key, { op: 'reply', id, expectedVersion: request.expectedVersion, reply }, async tx => {
      const current = await tx.productReview.findUnique({ where: { id } });
      if (!current) throw notFound();
      if (current.version !== request.expectedVersion) throw stale();
      if (current.status !== 'APPROVED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Only a published review can receive a reply.' });
      const now = new Date();
      const row = await tx.productReview.update({
        where: { id },
        data: reply ? { staffReply: reply, staffRepliedById: actorId, staffRepliedAt: now, version: { increment: 1 } } : { staffReply: null, staffRepliedById: null, staffRepliedAt: null, version: { increment: 1 } },
        include: adminInclude,
      });
      if (reply) await this.notifyCustomer(tx, row.customer?.userId ?? null, 'REVIEW_REPLIED', 'فروشگاه به نظر شما پاسخ داد', 'پاسخ فروشگاه به نظر شما برای این کالا ثبت شد', row.product.slug, `review:${id}:${row.version}:customer`);
      await this.audit.record({ actorId, requestId, action: reply ? 'review.replied' : 'review.reply_removed', entityType: 'product_review', entityId: id, before: { version: current.version, hadReply: Boolean(current.staffReply) }, after: { version: row.version } }, tx);
      return this.adminWithProof(tx, row);
    });
  }
}

type AdminReviewFilters = {
  page: number; status?: ProductReviewStatus; q?: string; productId?: string; customerId?: string;
  rating?: number; source?: ProductReviewSource; verified?: boolean; from?: Date; to?: Date;
};

export function summarize(rows: Array<[number, number]>): ReviewSummary {
  const counts: ReviewSummary['counts'] = [0, 0, 0, 0, 0];
  let count = 0;
  let tenths = 0;
  for (const [rating, quantity] of rows) {
    const value = rating * 10;
    if (!Number.isInteger(value) || value < 10 || value > 50) continue;
    counts[Math.floor((value + 5) / 10) - 1] += quantity;
    count += quantity;
    tenths += value * quantity;
  }
  const average = count ? Math.floor((2 * tenths + count) / (2 * count)) / 10 : null;
  return { count, average, counts };
}
