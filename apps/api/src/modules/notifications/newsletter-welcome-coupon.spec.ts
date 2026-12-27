import { describe, expect, it, vi } from 'vitest';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';
import { issueNewsletterWelcomeCoupon, newsletterWelcomeReadiness, newsletterWelcomeSmsApproved, queueNewsletterWelcomeSms, readNewsletterWelcomeOffer, readNewsletterWelcomeSmsText } from './newsletter-welcome-coupon';

const now = new Date('2026-12-25T12:00:00Z');
const env = {
  NODE_ENV: 'production',
  NEWSLETTER_SMS_ENABLED: 'true',
  NEWSLETTER_SMS_APPROVED_POLICY_VERSION: NEWSLETTER_CONSENT_VERSION,
  NEWSLETTER_SMS_API_KEY: 'fixture',
  NEWSLETTER_SMS_LINE_NUMBER: '3000000000',
  NEWSLETTER_SMS_MAX_RECIPIENTS: '20',
  NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '1000',
  NEWSLETTER_SMS_DAILY_MAX_SENDS: '20',
  NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '24',
  NEWSLETTER_WELCOME_COUPON_ENABLED: 'true',
  NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED: 'true',
  NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION: NEWSLETTER_CONSENT_VERSION,
  NEWSLETTER_WELCOME_PROMOTION_ID: 'configured-promotion',
  NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: '1',
};
const promotion = {
  id: 'configured-promotion', version: 1, mode: 'COUPON', kind: 'FIXED_CART',
  isActive: true, customerId: null, tradeOnly: false, startsAt: null,
  endsAt: new Date('2027-01-01T00:00:00Z'), maxRedemptions: 20,
  usedCount: 0, perCustomerLimit: 1, percentBp: null, amount: 1000n, firstPurchaseOnly: false, minOrder: 5000n, maxOrder: null, maxDiscount: null, stackable: false, _count: { targets: 0 }, shippingGeography: null, shippingMethodCode: null, shippingMinimumQuantity: null,
};
function harness() {
  const seen = new Set<string>();
  const tx = {
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'customer-fixture' }) },
    promotion: { findUnique: vi.fn().mockResolvedValue(promotion) },
    order: { count: vi.fn().mockResolvedValue(0) },
    promotionRedemption: { count: vi.fn().mockResolvedValue(0) },
    coupon: {
      findUnique: vi.fn().mockResolvedValue(null),
      createMany: vi.fn(async ({ data }: { data: { code: string } }) => {
        if (seen.has(data.code)) return { count: 0 };
        seen.add(data.code);
        return { count: 1 };
      }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'coupon-fixture' }),
    },
  };
  return { tx, issue: (e: NodeJS.ProcessEnv = env) =>
    issueNewsletterWelcomeCoupon(tx as never, 'user-fixture', now, e) };
}
describe('newsletter welcome coupon issuance', () => {
  it('does not access the database without explicit and current policy approval', async () => {
    const { tx, issue } = harness();
    for (const patch of [{ NEWSLETTER_WELCOME_COUPON_ENABLED: undefined },
      { NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED: 'false' },
      { NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION: 'old' },
      { NEWSLETTER_WELCOME_PROMOTION_ID: '' },
      { NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: undefined },
      { NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: '01' },
      { NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: '2147483648' },
      { NEWSLETTER_SMS_ENABLED: 'false' }]) {
      await expect(issue({ ...env, ...patch })).resolves.toBeNull();
    }
    expect(tx.customer.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a promotion whose editor revision changed until its new terms are explicitly approved', async () => {
    const { tx, issue } = harness();
    const modified = { ...promotion, version: 2, amount: 2000n };
    tx.promotion.findUnique.mockResolvedValueOnce(modified);
    await expect(issue()).resolves.toBeNull();
    expect(tx.coupon.createMany).not.toHaveBeenCalled();
    tx.promotion.findUnique.mockResolvedValueOnce(modified);
    await expect(issue({ ...env, NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: '2' }))
      .resolves.toEqual({ couponId: 'coupon-fixture', promotionId: promotion.id });
  });

  it('issues only a one-use customer-bound coupon, once even across campaign changes', async () => {
    const { tx, issue } = harness();
    await expect(issue()).resolves.toEqual({ couponId: 'coupon-fixture', promotionId: promotion.id });
    expect(tx.coupon.createMany).toHaveBeenCalledWith({
      data: { promotionId: promotion.id, customerId: 'customer-fixture',
        code: expect.stringMatching(/^NW[0-9A-F]{38}$/u), maxRedemptions: 1, isActive: true, welcomePromotionVersion: 1 },
      skipDuplicates: true,
    });
    await expect(issue()).resolves.toBeNull();
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, id: 'another-promotion' });
    await expect(issue({ ...env, NEWSLETTER_WELCOME_PROMOTION_ID: 'another-promotion' })).resolves.toBeNull();
    expect(tx.coupon.findUniqueOrThrow).toHaveBeenCalledTimes(1);
  });

  it('does not issue a coupon for an existing reserved/confirmed use or an ineligible first purchase', async () => {
    const { tx, issue } = harness();
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, firstPurchaseOnly: true });
    tx.order.count.mockResolvedValueOnce(1);
    await expect(issue()).resolves.toBeNull();
    expect(tx.order.count).toHaveBeenCalledWith({
      where: { customerId: 'customer-fixture', status: { in: ['PENDING_PAYMENT', 'PAID', 'CREDIT_APPROVED'] } },
    });
    tx.promotionRedemption.count.mockResolvedValueOnce(1);
    await expect(issue()).resolves.toBeNull();
    expect(tx.promotionRedemption.count).toHaveBeenCalledWith({
      where: { promotionId: promotion.id, customerId: 'customer-fixture', status: { in: ['RESERVED', 'CONFIRMED'] } },
    });
    expect(tx.coupon.createMany).not.toHaveBeenCalled();
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, firstPurchaseOnly: true });
    await expect(issue()).resolves.toEqual({ couponId: 'coupon-fixture', promotionId: promotion.id });
  });

  it('fails closed for missing or incompatible commercial policy', async () => {
    const { tx, issue } = harness();
    for (const patch of [{ isActive: false }, { mode: 'AUTOMATIC' },
      { customerId: 'different-customer' }, { tradeOnly: true },
      { perCustomerLimit: null }, { maxRedemptions: null }, { usedCount: 20 },
      { endsAt: null }, { endsAt: now }, { startsAt: new Date('2027-01-01T00:00:00Z') },
      { amount: 0n }, { kind: 'PERCENTAGE', percentBp: 10001 }, { kind: 'PERCENTAGE', percentBp: 100, maxDiscount: null },
      { _count: { targets: 1 } }, { shippingMethodCode: 'post' }, { kind: 'FREE_SHIPPING' }]) {
      tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, ...patch });
      await expect(issue()).resolves.toBeNull();
    }
    expect(tx.coupon.createMany).not.toHaveBeenCalled();
  });
});

describe('welcome code read-only presentation', () => {
  it('shows exact approved terms before consent without code, and a customer-bound code only on current consent', async () => {
    const { tx } = harness();
    const read = (current: boolean) => readNewsletterWelcomeOffer(tx as never, 'user-fixture', current, now, env);
    expect(await read(false)).toMatchObject({ status: 'AVAILABLE', code: null, amountIrr: '1000',
      minOrderIrr: '5000', maxOrderIrr: null, maxDiscountIrr: '1000', campaignMaxDiscountIrr: '20000',
      maxRedemptions: 20, firstPurchaseOnly: false, stackable: false, expiresAt: '2027-01-01T00:00:00.000Z' });
    await expect(read(true)).resolves.toBeNull();
    const coupon = { customerId: 'customer-fixture', promotionId: promotion.id, isActive: true, usedCount: 0, maxRedemptions: 1, welcomePromotionVersion: 1 };
    tx.coupon.findUnique.mockResolvedValue(coupon);
    expect(await read(true)).toMatchObject({ status: 'ISSUED', code: expect.stringMatching(/^NW[0-9A-F]{38}$/u) });
    await expect(read(false)).resolves.toBeNull();
    for (const patch of [{ customerId: 'other' }, { promotionId: 'old' }, { isActive: false }, { usedCount: 1 }, { maxRedemptions: null }, { welcomePromotionVersion: null }, { welcomePromotionVersion: 2 }]) {
      tx.coupon.findUnique.mockResolvedValueOnce({ ...coupon, ...patch });
      await expect(read(true)).resolves.toBeNull();
    }
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, version: 2 });
    await expect(read(true)).resolves.toBeNull();
    expect(tx.coupon.createMany).not.toHaveBeenCalled();
  });
  it('reports commissioning blockers without code, secret or DB reads when disabled', async () => {
    const { tx } = harness();
    expect(await newsletterWelcomeReadiness(tx as never, now, {})).toEqual({ ready: false, blockingReason: 'DISABLED' });
    expect(await newsletterWelcomeReadiness(tx as never, now, { ...env, NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED: '' }))
      .toEqual({ ready: false, blockingReason: 'DISPLAY_NOT_APPROVED' });
    expect(tx.promotion.findUnique).not.toHaveBeenCalled();
    expect(await newsletterWelcomeReadiness(tx as never, now, env)).toEqual({ ready: true, blockingReason: null });
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, kind: 'PERCENTAGE', percentBp: 250 });
    expect(await newsletterWelcomeReadiness(tx as never, now, env)).toEqual({ ready: false, blockingReason: 'UNSUPPORTED_TERMS' });
    tx.promotion.findUnique.mockResolvedValueOnce({ ...promotion, kind: 'PERCENTAGE', percentBp: 250, maxDiscount: 123n });
    expect(await readNewsletterWelcomeOffer(tx as never, 'user-fixture', false, now, env))
      .toMatchObject({ code: null, percentBp: 250, amountIrr: null, maxDiscountIrr: '123', campaignMaxDiscountIrr: '2460' });
  });
});


describe('welcome SMS outbox and private dispatch content', () => {
  const approved = { ...env, NEWSLETTER_WELCOME_SMS_ENABLED: 'true',
    NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION: NEWSLETTER_CONSENT_VERSION };
  const issued = { couponId: 'coupon-fixture', promotionId: promotion.id };
  const coupon = { customerId: 'customer-fixture', promotionId: promotion.id, isActive: true, usedCount: 0,
    maxRedemptions: 1, welcomePromotionVersion: 1 };
  async function fixture() {
    const { tx, issue } = harness();
    await issue();
    const code = tx.coupon.createMany.mock.calls[0]![0].data.code;
    const db = { ...tx, newsletterDelivery: { createMany: vi.fn() },
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'locked' }]) };
    db.coupon.findUnique.mockResolvedValue({ ...coupon, code });
    return { db, code };
  }
  it('requires independent current approval and stores a reference, not the code or destination', async () => {
    const { db, code } = await fixture();
    for (const patch of [{ NEWSLETTER_WELCOME_SMS_ENABLED: undefined },
      { NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION: 'old' }, { NEWSLETTER_SMS_ENABLED: 'false' }]) {
      expect(newsletterWelcomeSmsApproved({ ...approved, ...patch })).toBe(false);
      await queueNewsletterWelcomeSms(db as never, 'user-fixture', 4, issued, now, { ...approved, ...patch });
    }
    expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
    await queueNewsletterWelcomeSms(db as never, 'user-fixture', 4, issued, now, approved);
    expect(db.newsletterDelivery.createMany).toHaveBeenCalledWith({ skipDuplicates: true, data: [{
      userId: 'user-fixture', channel: 'SMS', sourceKey: 'newsletter-welcome:coupon-fixture', consentGeneration: 4,
      content: 'هدیه عضویت خبرنامه', expiresAt: new Date(now.getTime() + 3600000),
    }] });
    expect(JSON.stringify(db.newsletterDelivery.createMany.mock.calls)).not.toContain(code);
    db.coupon.findUnique.mockResolvedValue(null);
    await queueNewsletterWelcomeSms(db as never, 'user-fixture', 4, issued, now, approved);
    expect(db.newsletterDelivery.createMany).toHaveBeenCalledOnce();
  });
  it('resolves only the exact active customer-bound coupon and fails closed on edits, malformed sources or deleted locks', async () => {
    const { db, code } = await fixture();
    const read = (source = 'newsletter-welcome:coupon-fixture', e: NodeJS.ProcessEnv = approved) =>
      readNewsletterWelcomeSmsText(db as never, 'user-fixture', source, now, e);
    expect(await read('wrong-prefix')).toBeNull();
    expect(await read('newsletter-welcome:')).toBeNull();
    expect(await read(undefined, env)).toBeNull();
    expect(await read()).toContain(code);
    expect((await read())!.length).toBeLessThanOrEqual(90);
    db.$queryRaw.mockResolvedValueOnce([]);
    expect(await read()).toBeNull();
    db.$queryRaw.mockResolvedValueOnce([{ id: 'promotion' }]).mockResolvedValueOnce([]);
    expect(await read()).toBeNull();
    db.coupon.findUnique.mockResolvedValueOnce(null);
    expect(await read()).toBeNull();
    db.coupon.findUnique.mockResolvedValueOnce({ code, promotionId: 'other' });
    expect(await read()).toBeNull();
    db.promotion.findUnique.mockResolvedValueOnce({ ...promotion, version: 2 });
    expect(await read()).toBeNull();
    db.coupon.findUnique.mockResolvedValueOnce({ ...coupon, code: 'different' });
    expect(await read()).toBeNull();
    db.coupon.findUnique.mockResolvedValueOnce({ ...coupon, code }).mockResolvedValueOnce({ ...coupon, code, usedCount: 1 });
    expect(await read()).toBeNull();
  });
});
