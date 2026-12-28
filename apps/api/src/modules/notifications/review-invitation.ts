import type { NewsletterDelivery, Prisma } from '@prisma/client';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { publicProductWhere } from '../catalog/public-catalog-policy';
import { STAFF_DELIVERY_PROOF_PREFIX } from '../orders/shipment-command-utils';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';
import {
  REVIEW_INVITATION_CONSENT_VERSION, REVIEW_INVITATION_LIFETIME_MS, REVIEW_INVITATION_SOURCE_PREFIX,
  reviewInvitationCutoff, reviewInvitationReadiness, reviewInvitationSourceKey, reviewInvitationText,
} from './review-invitation-policy';

async function activeConsent(tx: Prisma.TransactionClient, userId: string) {
  const [consent] = await tx.$queryRaw<{ newsletterGeneration: number; reviewGeneration: number; optedInAt: Date }[]>`
    SELECT n.version AS "newsletterGeneration", r.version AS "reviewGeneration",
      GREATEST(n."optedInAt", r."optedInAt") AS "optedInAt"
    FROM "NewsletterConsent" n JOIN "ReviewInvitationConsent" r ON r."userId" = n."userId"
    JOIN "User" u ON u.id = n."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
    JOIN "Customer" c ON c."userId" = u.id AND c.status::text = 'ACTIVE'
    WHERE n."userId" = ${userId} AND n.channel::text = 'SMS'
      AND n."optedInAt" IS NOT NULL AND n."consentVersion" = ${NEWSLETTER_CONSENT_VERSION}
      AND r."optedInAt" IS NOT NULL AND r."policyVersion" = ${REVIEW_INVITATION_CONSENT_VERSION}
      AND r."newsletterGeneration" = n.version
      AND u."isMobileVerified" AND u.mobile = c.mobile AND u.mobile ~ '^[+]989[0-9]{9}$'
      AND n."verifiedAt" = u."mobileVerifiedAt"`;
  return consent ?? null;
}

function orderWhere(orderId: string, userId: string, from: Date, now: Date): Prisma.OrderWhereInput {
  return {
    id: orderId, customer: { userId, status: 'ACTIVE' }, status: 'PAID',
    shipment: { isNot: null }, returns: { none: {} }, creditReturns: { none: {} },
    payments: { some: { status: 'PAID', gatewayEnvironment: 'live', referenceId: { not: null }, refundedAmount: 0n }, none: { OR: [
      { status: { in: ['REFUNDED', 'PARTIALLY_REFUNDED'] } }, { refundedAmount: { gt: 0n } }, { refunds: { some: {} } },
    ] } },
    fulfillment: { is: { status: 'DELIVERED', transitions: { some: {
      from: 'SHIPPED', to: 'DELIVERED', actorId: { not: null }, reason: { startsWith: STAFF_DELIVERY_PROOF_PREFIX, not: STAFF_DELIVERY_PROOF_PREFIX }, createdAt: { gte: from, lte: now },
    } } } },
  };
}

async function candidates(tx: Prisma.TransactionClient, orderId: string, userId: string, from: Date, now: Date, productId?: string) {
  return tx.orderItem.findMany({
    where: {
      order: orderWhere(orderId, userId, from, now), quantity: { gt: 0 },
      variant: { product: { ...publicProductWhere, ...(productId ? { id: productId } : {}), status: 'ACTIVE',
        variants: { some: { status: 'ACTIVE', isActive: true } },
        reviews: { none: { customer: { userId } } } } },
    },
    orderBy: [{ ordinal: 'asc' }, { id: 'asc' }], take: 40,
    select: { variant: { select: { product: { select: { id: true, slug: true } } } } },
  });
}

function notBefore(cutoff: Date, optedInAt: Date, now: Date): Date {
  return new Date(Math.max(cutoff.getTime(), optedInAt.getTime() + 1, now.getTime() - REVIEW_INVITATION_LIFETIME_MS));
}

/** Same durable outbox transaction as the delivery event. No provider call and
 * no historical scan. At most one invitation per order and per user/product. */
export async function queueReviewInvitation(tx: Prisma.TransactionClient, orderId: string, eventCreatedAt: Date, now = new Date()): Promise<void> {
  if (!reviewInvitationReadiness(process.env, now).ready) return;
  const cutoff = reviewInvitationCutoff()!;
  if (!(eventCreatedAt instanceof Date) || eventCreatedAt < cutoff || eventCreatedAt > now
    || now.getTime() - eventCreatedAt.getTime() >= REVIEW_INVITATION_LIFETIME_MS) return;
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { customer: { select: { userId: true } } } });
  const userId = order?.customer.userId;
  if (!userId) return;
  const consent = await activeConsent(tx, userId);
  if (!consent || eventCreatedAt <= consent.optedInAt) return;
  if (await tx.newsletterDelivery.findFirst({ where: { userId, channel: 'SMS', reviewOrderId: orderId }, select: { id: true } })) return;
  const rows = await candidates(tx, orderId, userId, notBefore(cutoff, consent.optedInAt, now), eventCreatedAt);
  // A bounded deterministic choice; avoid sending repeated invitations for a
  // previously invited product even on another later order.
  const eligible = rows.flatMap(({ variant: { product } }) => {
    const sourceKey = reviewInvitationSourceKey(product.id);
    const content = reviewInvitationText(product.slug);
    return sourceKey && content ? [{ sourceKey, content }] : [];
  });
  if (!eligible.length) return;
  const prior = await tx.newsletterDelivery.findMany({ where: { userId, channel: 'SMS', sourceKey: { in: eligible.map(row => row.sourceKey) } }, select: { sourceKey: true } });
  const known = new Set(prior.map(row => row.sourceKey));
  const selected = eligible.find(row => !known.has(row.sourceKey));
  if (!selected) return;
  await tx.newsletterDelivery.createMany({ skipDuplicates: true, data: {
    ...selected, userId, channel: 'SMS', consentGeneration: consent.newsletterGeneration,
    reviewConsentGeneration: consent.reviewGeneration, reviewOrderId: orderId,
    expiresAt: new Date(eventCreatedAt.getTime() + REVIEW_INVITATION_LIFETIME_MS),
  } });
}

/** Claim-time proof is independent from the persisted message. The existing
 * queue already locks the global newsletter generation and verified identity. */
export async function readReviewInvitationSmsText(tx: Prisma.TransactionClient, row: NewsletterDelivery, now: Date): Promise<string | null> {
  if (!reviewInvitationReadiness(process.env, now).ready || row.campaignId || !row.reviewOrderId
      || !Number.isSafeInteger(row.reviewConsentGeneration) || row.expiresAt <= now) return null;
  const productId = row.sourceKey.slice(REVIEW_INVITATION_SOURCE_PREFIX.length);
  if (!row.sourceKey.startsWith(REVIEW_INVITATION_SOURCE_PREFIX) || reviewInvitationSourceKey(productId) !== row.sourceKey) return null;
  await tx.$queryRaw`SELECT "userId" FROM "ReviewInvitationConsent" WHERE "userId" = ${row.userId} FOR UPDATE`;
  const consent = await activeConsent(tx, row.userId);
  if (!consent || consent.newsletterGeneration !== row.consentGeneration || consent.reviewGeneration !== row.reviewConsentGeneration) return null;
  // Serialize with the order command/refund/fulfillment lock before checking
  // delivered proof and current product/review eligibility.
  const [hi, lo] = advisoryLockIdKey('order', row.reviewOrderId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int, ${lo}::int)`;
  const rows = await candidates(tx, row.reviewOrderId, row.userId, notBefore(reviewInvitationCutoff()!, consent.optedInAt, now), now, productId);
  return rows[0] ? reviewInvitationText(rows[0].variant.product.slug) : null;
}
