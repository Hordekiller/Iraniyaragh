import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { NEWSLETTER_CONSENT_VERSION, newsletterSmsPolicy } from './newsletter-policy';

type Issuance = { couponId: string; promotionId: string };

/**
 * Only run inside the serializable consent command, on a newly granted verified
 * SMS consent. A campaign must be explicitly approved and manually configured
 * in the existing promotions engine. No amount or expiry is supplied here.
 */
export async function issueNewsletterWelcomeCoupon(
  tx: Prisma.TransactionClient, userId: string, now: Date,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Issuance | null> {
  const promotionId = env.NEWSLETTER_WELCOME_PROMOTION_ID;
  const approvedPromotionVersion = env.NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION;
  if (env.NEWSLETTER_WELCOME_COUPON_ENABLED !== 'true' ||
      env.NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION !== NEWSLETTER_CONSENT_VERSION ||
      !promotionId || !/^[A-Za-z0-9_-]{1,100}$/u.test(promotionId) ||
      !approvedPromotionVersion || !/^[1-9][0-9]{0,9}$/u.test(approvedPromotionVersion) ||
      Number(approvedPromotionVersion) > 2147483647 || !newsletterSmsPolicy(env)) return null;

  const customer = await tx.customer.findFirst({
    where: { userId, status: 'ACTIVE' }, select: { id: true },
  });
  if (!customer) return null;
  const promotion = await tx.promotion.findUnique({
    where: { id: promotionId },
    select: { id: true, version: true, mode: true, kind: true, isActive: true, customerId: true,
      startsAt: true, endsAt: true, maxRedemptions: true, usedCount: true,
      perCustomerLimit: true, percentBp: true, amount: true, tradeOnly: true, firstPurchaseOnly: true },
  });
  // The admin editor increments version on rule or activation changes; a
  // matching ID alone does not prove that the approved offer is unchanged.
  if (!promotion || String(promotion.version) !== approvedPromotionVersion || !promotion.isActive || promotion.mode !== 'COUPON' ||
      promotion.customerId !== null || promotion.tradeOnly ||
      promotion.perCustomerLimit !== 1 || promotion.maxRedemptions === null ||
      promotion.usedCount >= promotion.maxRedemptions ||
      (promotion.startsAt !== null && promotion.startsAt > now) ||
      !promotion.endsAt || promotion.endsAt <= now ||
      !((promotion.kind === 'PERCENTAGE' && promotion.percentBp !== null &&
          promotion.percentBp >= 1 && promotion.percentBp <= 10000) ||
        (promotion.kind === 'FIXED_CART' && promotion.amount !== null && promotion.amount > 0n))) return null;

  // Match the checkout engine's account-level eligibility before issuing.
  // No cart-specific target, minimum spend or redemption capacity is promised
  // here; the checkout engine rechecks those at use.
  if (promotion.firstPurchaseOnly && await tx.order.count({
    where: { customerId: customer.id, status: { in: ['PENDING_PAYMENT', 'PAID', 'CREDIT_APPROVED'] } },
  })) return null;
  if (await tx.promotionRedemption.count({
    where: { promotionId, customerId: customer.id, status: { in: ['RESERVED', 'CONFIRMED'] } },
  }) >= promotion.perCustomerLimit) return null;

  // Stable globally per customer, not per command/consent generation or campaign.
  // Coupon uniqueness is the durable guard after idempotency records expire.
  // This digest is not a bearer credential: checkout also requires customerId.
  const code = 'NW' + createHash('sha256').update('newsletter-welcome:v1:')
    .update(customer.id).digest('hex').slice(0, 38).toUpperCase();
  const inserted = await tx.coupon.createMany({
    data: { promotionId, code, customerId: customer.id, maxRedemptions: 1, isActive: true },
    skipDuplicates: true,
  });
  // Never reactivate, reassign, replace, or expose a pre-existing coupon.
  if (inserted.count !== 1) return null;
  const coupon = await tx.coupon.findUniqueOrThrow({
    where: { code }, select: { id: true },
  });
  return { couponId: coupon.id, promotionId: promotion.id };
}
