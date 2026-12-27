import { createHash } from 'node:crypto';
import type { NewsletterWelcomeBlocker, NewsletterWelcomeOffer, NewsletterWelcomeReadiness } from '@iranyaragh/contracts';
import type { Prisma } from '@prisma/client';
import { NEWSLETTER_CONSENT_VERSION, newsletterSmsPolicy } from './newsletter-policy';

type Issuance = { couponId: string; promotionId: string };
const welcomeSmsPrefix = 'newsletter-welcome:';
const welcomeSmsContent = 'هدیه عضویت خبرنامه';

/** Separate approval for the welcome message on the commissioned marketing line. */
export function newsletterWelcomeSmsApproved(env = process.env): boolean {
  return env.NEWSLETTER_WELCOME_SMS_ENABLED === 'true' &&
    env.NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION === NEWSLETTER_CONSENT_VERSION && Boolean(newsletterSmsPolicy(env));
}

/** The durable outbox stores only a coupon reference, never a code or mobile. */
export async function queueNewsletterWelcomeSms(tx: Prisma.TransactionClient, userId: string, generation: number,
  issued: Issuance, now: Date, env = process.env): Promise<void> {
  if (!newsletterWelcomeSmsApproved(env)) return;
  const sourceKey = welcomeSmsPrefix + issued.couponId;
  const offer = await readNewsletterWelcomeOffer(tx, userId, true, now, env);
  if (!offer?.code || offer.status !== 'ISSUED') return;
  await tx.newsletterDelivery.createMany({ skipDuplicates: true, data: [{
    userId, channel: 'SMS', sourceKey, consentGeneration: generation, content: welcomeSmsContent,
    expiresAt: new Date(Math.min(now.getTime() + 60 * 60_000, Date.parse(offer.expiresAt))),
  }] });
}

/** Resolve the code only inside a dispatch claim, after consent and identity recheck. */
export async function readNewsletterWelcomeSmsText(tx: Prisma.TransactionClient, userId: string, sourceKey: string,
  now: Date, env = process.env): Promise<string | null> {
  if (!newsletterWelcomeSmsApproved(env) || !sourceKey.startsWith(welcomeSmsPrefix)) return null;
  const couponId = sourceKey.slice(welcomeSmsPrefix.length);
  if (!/^[A-Za-z0-9_-]{1,100}$/u.test(couponId)) return null;
  // Bind to the exact queued coupon rather than substituting a new offer after reapproval.
  const coupon = await tx.coupon.findUnique({ where: { id: couponId }, select: { code: true, promotionId: true } });
  if (!coupon || coupon.promotionId !== env.NEWSLETTER_WELCOME_PROMOTION_ID) return null;
  // Lock promotion and coupon against concurrent edits; recheck the exact record.
  const [lockedPromotion] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Promotion" WHERE id=${coupon.promotionId} FOR SHARE`;
  const [lockedCoupon] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Coupon" WHERE id=${couponId} FOR SHARE`;
  if (!lockedPromotion || !lockedCoupon) return null;
  const offer = await readNewsletterWelcomeOffer(tx, userId, true, now, env);
  if (offer?.status !== 'ISSUED' || offer.code !== coupon.code) return null;
  return `کد تخفیف عضویت: ${offer.code}\nشرایط در حساب کاربری`;
}

const campaignSelect = {
  id: true, version: true, mode: true, kind: true, isActive: true, customerId: true,
  startsAt: true, endsAt: true, maxRedemptions: true, usedCount: true,
  perCustomerLimit: true, percentBp: true, amount: true, tradeOnly: true, firstPurchaseOnly: true,
  minOrder: true, maxOrder: true, maxDiscount: true, stackable: true,
  shippingGeography: true, shippingMethodCode: true, shippingMinimumQuantity: true,
  _count: { select: { targets: true } },
} satisfies Prisma.PromotionSelect;
type Campaign = Prisma.PromotionGetPayload<{ select: typeof campaignSelect }>;
type CampaignResult = { campaign: Campaign | null; readiness: NewsletterWelcomeReadiness };
const blocked = (blockingReason: NewsletterWelcomeBlocker): CampaignResult =>
  ({ campaign: null, readiness: { ready: false, blockingReason } });
const positive = (n: bigint | null): n is bigint => n !== null && n > 0n;

// Approved terms must be representable without opaque product/brand IDs or
// guessing a monetary ceiling. Unsupported targeted promotions remain inactive.
function campaignCeiling(p: Campaign): bigint | null {
  if (p.kind === 'PERCENTAGE' && p.percentBp !== null && p.percentBp >= 1 && p.percentBp <= 10000 && positive(p.maxDiscount))
    return p.maxDiscount;
  if (p.kind === 'FIXED_CART' && positive(p.amount))
    return p.maxDiscount === null ? p.amount : positive(p.maxDiscount) ? (p.amount < p.maxDiscount ? p.amount : p.maxDiscount) : null;
  return null;
}

async function approvedCampaign(tx: Prisma.TransactionClient, now: Date, env: NodeJS.ProcessEnv): Promise<CampaignResult> {
  if (env.NEWSLETTER_WELCOME_COUPON_ENABLED !== 'true') return blocked('DISABLED');
  // Issuance must not silently create rewards that customers cannot retrieve.
  if (env.NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED !== 'true') return blocked('DISPLAY_NOT_APPROVED');
  if (!newsletterSmsPolicy(env)) return blocked('SMS_NOT_READY');
  const promotionId = env.NEWSLETTER_WELCOME_PROMOTION_ID;
  const approvedVersion = env.NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION;
  if (env.NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION !== NEWSLETTER_CONSENT_VERSION ||
      !promotionId || !/^[A-Za-z0-9_-]{1,100}$/u.test(promotionId) ||
      !approvedVersion || !/^[1-9][0-9]{0,9}$/u.test(approvedVersion) || Number(approvedVersion) > 2147483647)
    return blocked('APPROVAL_MISSING');
  const p = await tx.promotion.findUnique({ where: { id: promotionId }, select: campaignSelect });
  if (!p || !p.isActive || p.mode !== 'COUPON' || (p.startsAt !== null && p.startsAt > now) || !p.endsAt || p.endsAt <= now)
    return blocked('PROMOTION_UNAVAILABLE');
  if (String(p.version) !== approvedVersion) return blocked('PROMOTION_REVISION_CHANGED');
  if (p.customerId !== null || p.tradeOnly || p.perCustomerLimit !== 1 || !p.maxRedemptions || p.maxRedemptions < 1 ||
      p._count.targets !== 0 || p.shippingGeography !== null || p.shippingMethodCode !== null || p.shippingMinimumQuantity !== null || campaignCeiling(p) === null ||
      (p.minOrder !== null && p.minOrder < 0n) || (p.maxOrder !== null && p.maxOrder <= 0n) ||
      (p.minOrder !== null && p.maxOrder !== null && p.minOrder > p.maxOrder))
    return blocked('UNSUPPORTED_TERMS');
  if (p.usedCount >= p.maxRedemptions) return blocked('CAPACITY_EXHAUSTED');
  return { campaign: p, readiness: { ready: true, blockingReason: null } };
}

export async function newsletterWelcomeReadiness(tx: Prisma.TransactionClient, now: Date, env = process.env): Promise<NewsletterWelcomeReadiness> {
  return (await approvedCampaign(tx, now, env)).readiness;
}

async function eligibleCustomer(tx: Prisma.TransactionClient, p: Campaign, userId: string) {
  const customer = await tx.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { id: true } });
  if (!customer) return null;
  if (p.firstPurchaseOnly && await tx.order.count({
    where: { customerId: customer.id, status: { in: ['PENDING_PAYMENT', 'PAID', 'CREDIT_APPROVED'] } },
  })) return null;
  if (await tx.promotionRedemption.count({
    where: { promotionId: p.id, customerId: customer.id, status: { in: ['RESERVED', 'CONFIRMED'] } },
  }) >= p.perCustomerLimit!) return null;
  return customer;
}

// Stable globally per customer, not per consent generation or campaign.
// The existing checkout also requires customerId; the code itself is not authorization.
function offerRevision(p: Campaign) {
  return createHash('sha256').update('newsletter-welcome-offer:v1:').update(p.id).update(':').update(String(p.version)).digest('hex');
}

function welcomeCode(customerId: string) {
  return 'NW' + createHash('sha256').update('newsletter-welcome:v1:').update(customerId).digest('hex').slice(0, 38).toUpperCase();
}

/** Run only inside the serializable consent command on newly granted verified SMS consent. */
export async function issueNewsletterWelcomeCoupon(
  tx: Prisma.TransactionClient, userId: string, now: Date, env: NodeJS.ProcessEnv = process.env,
): Promise<Issuance | null> {
  const { campaign: p } = await approvedCampaign(tx, now, env);
  if (!p) return null;
  const customer = await eligibleCustomer(tx, p, userId);
  if (!customer) return null;
  const code = welcomeCode(customer.id);
  const inserted = await tx.coupon.createMany({
    data: { promotionId: p.id, code, customerId: customer.id, maxRedemptions: 1, isActive: true, welcomePromotionVersion: p.version }, skipDuplicates: true,
  });
  if (inserted.count !== 1) return null;
  const coupon = await tx.coupon.findUniqueOrThrow({ where: { code }, select: { id: true } });
  return { couponId: coupon.id, promotionId: p.id };
}

/** Read-only, verified-identity and current-consent snapshot from NewsletterService.me.
 * No code in a URI, audit or idempotency record; never return it to a different customer. */
export async function readNewsletterWelcomeOffer(
  tx: Prisma.TransactionClient, userId: string, currentConsent: boolean, now: Date, env: NodeJS.ProcessEnv = process.env,
): Promise<NewsletterWelcomeOffer | null> {
  const { campaign: p } = await approvedCampaign(tx, now, env);
  if (!p) return null;
  const customer = await eligibleCustomer(tx, p, userId);
  if (!customer) return null;
  const code = welcomeCode(customer.id);
  const coupon = await tx.coupon.findUnique({ where: { code }, select: {
    promotionId: true, customerId: true, isActive: true, maxRedemptions: true, usedCount: true, welcomePromotionVersion: true,
  } });
  if (currentConsent) {
    if (!coupon || coupon.customerId !== customer.id || coupon.promotionId !== p.id || coupon.welcomePromotionVersion !== p.version || !coupon.isActive ||
        coupon.maxRedemptions !== 1 || coupon.usedCount !== 0) return null;
  } else if (coupon) return null; // Withdrawal does not create a second offer; never expose a stale code.
  const ceiling = campaignCeiling(p)!;
  return {
    status: currentConsent ? 'ISSUED' : 'AVAILABLE', offerRevision: offerRevision(p), code: currentConsent ? code : null,
    kind: p.kind as NewsletterWelcomeOffer['kind'], amountIrr: p.kind === 'FIXED_CART' ? p.amount!.toString() : null,
    percentBp: p.kind === 'PERCENTAGE' ? p.percentBp : null,
    minOrderIrr: p.minOrder?.toString() ?? null, maxOrderIrr: p.maxOrder?.toString() ?? null,
    maxDiscountIrr: ceiling.toString(), campaignMaxDiscountIrr: (ceiling * BigInt(p.maxRedemptions!)).toString(),
    maxRedemptions: p.maxRedemptions!, expiresAt: p.endsAt!.toISOString(),
    firstPurchaseOnly: p.firstPurchaseOnly, stackable: p.stackable,
  };
}
