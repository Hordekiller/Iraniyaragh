import { NewsletterUnsubscribeService } from './newsletter-unsubscribe.service';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { NewsletterService } from './newsletter.service';
import { PromotionsService } from '../promotions/promotions.service';
import { NewsletterDeliveryService } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { InboxCampaignsService } from './inbox-campaigns.service';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';

vi.mock('./newsletter-sms-guard', async original => ({
  ...await original<typeof import('./newsletter-sms-guard')>(),
  newsletterSmsSendWindow: () => state.window,
  newsletterCampaignCutoff: () => state.campaignCutoff,
  newsletterAutomaticAlertCutoff: () => state.autoCutoff,
}));
const state = vi.hoisted(() => ({ ready: true, window: true, campaignCutoff: new Date(0) as Date | null, autoCutoff: new Date(0) as Date | null }));
vi.mock('./newsletter-policy', async importOriginal => ({
  ...await importOriginal<typeof import('./newsletter-policy')>(),
  newsletterSmsPolicy: () => state.ready ? {
    apiKey: 'isolated-test-only', lineNumber: 12345, timeoutMs: 500,
    maxRecipients: 10, dailyMaxSends: 10, minIntervalHours: 24, maxCostPerSendIrr: 1200,
  } : null,
}));

describe.sequential('newsletter real database consent/outbox', () => {
  const db = new PrismaService();
  const audit = { record: async () => undefined } as never;
  const idempotency = new CatalogIdempotencyService(db);
  const newsletter = new NewsletterService(db, idempotency, audit);
  const queue = new NewsletterDeliveryService(db);
  const campaigns = new InboxCampaignsService(db, idempotency, audit, queue);
  const suffix = randomUUID().slice(0, 8);
  const actors = ['subscriber', 'revoked', 'never', 'uncertain', 'welcome', 'welcome-delivery', 'welcome-withdrawn', 'welcome-stale', 'quiet-commission'].map(name => `newsletter-fixture-${suffix}-${name}`);
  const campaignIds: string[] = [];
  const welcomePromotionIds: string[] = [];
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await db.$connect();
    connected = true;
    for (const [index, id] of actors.entries()) {
      const digits = (BigInt(`0x${suffix}`) % 100_000_000n).toString().padStart(8, '0');
      const mobile = `+989${index}${digits}`;
      const verifiedAt = new Date();
      await db.user.create({ data: { id, mobile, status: 'ACTIVE', isMobileVerified: true, mobileVerifiedAt: verifiedAt,
        createdAt: new Date(verifiedAt.getTime() - 60_000) } });
      await db.customer.create({ data: { userId: id, mobile } });
    }
  });

  afterAll(async () => {
    if (!connected) return;
    await db.newsletterDelivery.deleteMany({ where: { userId: { in: actors } } });
    await db.inboxCampaign.deleteMany({ where: { id: { in: campaignIds } } });
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: { in: actors } } });
    await db.coupon.deleteMany({ where: { promotionId: { in: welcomePromotionIds } } });
    await db.promotion.deleteMany({ where: { id: { in: welcomePromotionIds } } });
    await db.customer.deleteMany({ where: { userId: { in: actors } } });
    await db.user.deleteMany({ where: { id: { in: actors } } });
    await db.$disconnect();
  });

  it('requires explicit consent, sends once, stops withdrawn membership and never replays unknown sends', async () => {
    const [subscriber, revoked, never, uncertain] = actors;
    // Stub provider before enabling any dispatch; an isolated CI never sends externally.
    const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send')
      .mockResolvedValue({ status: 'SUBMITTED', providerMessageId: '10001', providerPackId: '00000000-0000-4000-8000-000000000001' });
    const opt = (enabled: boolean, expectedGeneration = 0) => ({ channel: 'SMS' as const, enabled, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration });
    expect((await newsletter.me(never)).channels.sms.enabled).toBe(false);
    await newsletter.update(subscriber, opt(true), 'fixture-subscriber');
    await newsletter.update(revoked, opt(true), 'fixture-revoked-opt');
    await newsletter.update(uncertain, opt(true), 'fixture-unknown-opt');
    const now = new Date();
    await db.$transaction(tx => queue.queueAlerts(tx, [
      { userId: subscriber, sourceKey: 'commerce-cart:legacy:1', cartUpdatedAt: new Date(0), text: 'خبر' },
      { userId: revoked, sourceKey: 'commerce-watch:STOCK:v:fixture-revoked', text: 'خبر', watchCreatedAt: now },
      { userId: never, sourceKey: 'commerce-watch:STOCK:v:fixture-never', text: 'خبر', watchCreatedAt: now },
    ], now));
    expect(await db.newsletterDelivery.count({ where: { userId: subscriber, sourceKey: 'commerce-cart:legacy:1' } })).toBe(0);
    await newsletter.update(revoked, opt(false), 'fixture-withdraw');
    // Simulate retired generic idempotency records: a replay cannot resurrect consent.
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: revoked, scope: 'newsletter.consent' } });
    await expect(newsletter.update(revoked, opt(true), 'fixture-revoked-opt')).rejects.toMatchObject({ status: 409 });
    await queue.dispatch(now);
    expect(send).not.toHaveBeenCalled();
    expect(await db.newsletterDelivery.findUnique({ where: { userId_channel_sourceKey: {
      userId: revoked, channel: 'SMS', sourceKey: 'commerce-watch:STOCK:v:fixture-revoked',
    } } })).toMatchObject({ status: 'SUPPRESSED', resultReason: 'CONSENT_REVOKED' });

    const start = new Date(now.getTime() + 60_000);
    const end = new Date(start.getTime() + 60_000);
    expect(() => campaigns.schedule(subscriber, 'fixture-under-budget', {
      title: 'آزمایش', body: 'خبر', startsAt: start.toISOString(), endsAt: end.toISOString(),
      channel: 'SMS', maxRecipients: 2, budgetIrr: 1199,
    })).toThrow();
    const campaign = await campaigns.schedule(subscriber, 'fixture-campaign', {
      title: 'آزمایش', body: 'خبر', startsAt: start.toISOString(), endsAt: end.toISOString(),
      channel: 'SMS', maxRecipients: 2, budgetIrr: 2400, segment: 'WITHOUT_PREVIOUS_PAID_ORDER',
    });
    campaignIds.push(campaign.id);
    const uncertainMobile = (await db.user.findUniqueOrThrow({ where: { id: uncertain } })).mobile;
    send.mockImplementation(async mobile => mobile === uncertainMobile
      ? { status: 'UNKNOWN', reason: 'PROVIDER_RESULT_UNKNOWN' }
      : { status: 'SUBMITTED', providerMessageId: '10001', providerPackId: '00000000-0000-4000-8000-000000000001' });
    await Promise.all([queue.dispatch(start), queue.dispatch(new Date(start.getTime() + 1000))]);
    await queue.dispatch(new Date(start.getTime() + 2000));
    expect(send).toHaveBeenCalledTimes(2);
    const deliveries = await db.newsletterDelivery.findMany({ where: { campaignId: campaign.id } });
    expect(deliveries.map(row => [row.userId, row.status]).sort()).toEqual([[subscriber, 'SUBMITTED'], [uncertain, 'UNKNOWN']].sort());
    expect(deliveries.every(row => row.estimatedMaxCostIrr === 1200)).toBe(true);
    expect((await campaigns.list()).find(row => row.id === campaign.id)).toMatchObject({ submitted: 1, unknown: 1, delivered: 0 });

    // A new alert cannot exceed the existing per-person rolling frequency quota.
    const previousSettings = await db.commerceAlertSettings.findUnique({ where: { id: 'commerce' } });
    await db.commerceAlertSettings.upsert({ where: { id: 'commerce' }, create: { id: 'commerce', stockEnabled: true }, update: { stockEnabled: true } });
    await db.$transaction(tx => queue.queueAlerts(tx, [{ userId: subscriber, sourceKey: 'commerce-watch:STOCK:v:fixture-repeat-frequency', text: 'خبر', watchCreatedAt: start }], start));
    await queue.dispatch(new Date(start.getTime() + 3000));
    expect(send).toHaveBeenCalledTimes(2);
    expect(await db.newsletterDelivery.findUnique({ where: { userId_channel_sourceKey: {
      userId: subscriber, channel: 'SMS', sourceKey: 'commerce-watch:STOCK:v:fixture-repeat-frequency',
    } } })).toMatchObject({ status: 'SUPPRESSED', resultReason: 'FREQUENCY_LIMIT' });

    if (previousSettings) await db.commerceAlertSettings.update({ where: { id: 'commerce' }, data: { stockEnabled: previousSettings.stockEnabled } });
    else await db.commerceAlertSettings.delete({ where: { id: 'commerce' } });

    const subscriberMobile = (await db.user.findUniqueOrThrow({ where: { id: subscriber } })).mobile;
    const token = send.mock.calls.find(([mobile]) => mobile === subscriberMobile)?.[1].split('#').at(-1);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const unsubscribe = new NewsletterUnsubscribeService(db, audit);
    expect(await unsubscribe.revoke(token!)).toEqual({ processed: true });
    expect((await newsletter.me(subscriber)).channels.sms.enabled).toBe(false);
    await newsletter.update(subscriber, opt(true, (await newsletter.me(subscriber)).channels.sms.generation), 'fixture-re-enroll');
    expect(await unsubscribe.revoke(token!)).toEqual({ processed: true });
    expect((await newsletter.me(subscriber)).channels.sms.enabled).toBe(true);
    state.ready = false;
    await newsletter.update(subscriber, opt(false), 'fixture-disable-withdraw');
    expect((await newsletter.me(subscriber)).channels.sms).toMatchObject({ available: false, enabled: false });
    await queue.dispatch(new Date(start.getTime() + 4000));
    expect(send).toHaveBeenCalledTimes(2);
  }, 30_000);

  it('commits one bound welcome coupon across concurrent opt-ins, replays, withdrawal and a campaign change', async () => {
    const actor = actors[4]!;
    const customer = await db.customer.findUniqueOrThrow({ where: { userId: actor } });
    const other = await db.customer.findUniqueOrThrow({ where: { userId: actors[2]! } });
    const makePromotion = async () => {
      const row = await db.promotion.create({ data: {
        name: 'Isolated welcome fixture', mode: 'COUPON', kind: 'FIXED_CART', amount: 1000n,
        maxRedemptions: 10, perCustomerLimit: 1, endsAt: new Date(Date.now() + 600_000),
      } });
      welcomePromotionIds.push(row.id);
      return row;
    };
    const promotion = await makePromotion();
    state.ready = true;
    vi.stubEnv('NEWSLETTER_WELCOME_COUPON_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION', NEWSLETTER_CONSENT_VERSION);
    vi.stubEnv('NEWSLETTER_WELCOME_PROMOTION_ID', promotion.id);
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION', String(promotion.version));
    const opt = (enabled: boolean, expectedGeneration = 0) => ({ channel: 'SMS' as const, enabled, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration });
    const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send')
      .mockResolvedValue({ status: 'SUBMITTED', providerMessageId: 'fixture-only', providerPackId: '00000000-0000-4000-8000-000000000001' });
    send.mockClear();
    try {
      const preview = (await newsletter.me(actor)).welcomeCoupon;
      expect(preview).toMatchObject({ status: 'AVAILABLE', code: null, amountIrr: '1000' });
      const previewed = { ...opt(true), expectedWelcomeOfferRevision: preview!.offerRevision };
      const concurrent = await Promise.allSettled([
        newsletter.update(actor, previewed, 'fixture-welcome-concurrent-a'),
        newsletter.update(actor, previewed, 'fixture-welcome-concurrent-b'),
      ]);
      expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrent.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
      expect((await newsletter.me(actor)).channels.sms).toMatchObject({ enabled: true, generation: 1 });
      const [coupon] = await db.coupon.findMany({ where: { customerId: customer.id } });
      expect(coupon).toMatchObject({ promotionId: promotion.id, maxRedemptions: 1, usedCount: 0, isActive: true, welcomePromotionVersion: promotion.version });
      expect((await newsletter.me(actor)).welcomeCoupon).toMatchObject({ status: 'ISSUED', code: coupon!.code });
      expect((await newsletter.me(actors[2]!)).welcomeCoupon).toMatchObject({ status: 'AVAILABLE', code: null });
      expect(await db.coupon.count({ where: { customerId: customer.id } })).toBe(1);
      const price = await new PromotionsService().price(db, {
        customerId: other.id, couponCode: coupon!.code, shipping: 0n, now: new Date(),
        lines: [{ variantId: 'fixture', productId: 'fixture', categoryId: null, brandId: null, unitPrice: 5000n, quantity: 1 }],
      });
      expect(price.couponError?.code).toBe('COUPON_NOT_ELIGIBLE');
      const pricing = { customerId: customer.id, couponCode: coupon!.code, shipping: 0n, now: new Date(),
        lines: [{ variantId: 'fixture', productId: 'fixture', categoryId: null, brandId: null, unitPrice: 5000n, quantity: 1 }] };
      const previouslyPriced = await new PromotionsService().price(db, pricing);
      expect(previouslyPriced.couponError).toBeNull();
      expect(previouslyPriced.result.applied.some(row => row.couponId === coupon!.id)).toBe(true);
      await expect(db.coupon.create({ data: {
        promotionId: promotion.id, code: 'NW' + 'F'.repeat(38), maxRedemptions: 1, welcomePromotionVersion: promotion.version,
      } })).rejects.toThrow();
      await expect(db.coupon.create({ data: {
        promotionId: promotion.id, code: 'NW' + 'E'.repeat(38), customerId: customer.id, maxRedemptions: 1, welcomePromotionVersion: promotion.version,
      } })).rejects.toThrow();
      await expect(db.coupon.update({ where: { id: coupon!.id }, data: { welcomePromotionVersion: promotion.version + 1 } })).rejects.toThrow();
      const legacy = await db.coupon.create({ data: {
        promotionId: promotion.id, code: 'LEGACY' + suffix.toUpperCase(), customerId: other.id, maxRedemptions: 1,
      } });
      const edited = await db.promotion.update({ where: { id: promotion.id }, data: { amount: 2000n, version: { increment: 1 } } });
      vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION', String(edited.version));
      expect((await newsletter.me(actor)).welcomeCoupon).toBeNull();
      expect((await new PromotionsService().price(db, pricing)).couponError?.code).toBe('COUPON_INACTIVE');
      await expect(db.$transaction(tx => new PromotionsService().reserve(tx, {
        orderId: 'no-order-should-ever-be-written', customerId: customer.id, result: previouslyPriced.result, now: new Date(),
      }))).rejects.toMatchObject({ code: 'COUPON_INACTIVE' });
      expect(await db.promotion.findUnique({ where: { id: promotion.id }, select: { usedCount: true } })).toEqual({ usedCount: 0 });
      expect((await new PromotionsService().price(db, { ...pricing, customerId: other.id, couponCode: legacy.code })).couponError).toBeNull();
      await newsletter.update(actor, opt(false), 'fixture-welcome-withdraw');
      expect((await newsletter.me(actor)).welcomeCoupon).toBeNull();
      await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: actor, scope: 'newsletter.consent' } });
      await expect(newsletter.update(actor, opt(true), 'fixture-welcome-concurrent-a')).rejects.toMatchObject({ status: 409 });
      const next = await makePromotion();
      vi.stubEnv('NEWSLETTER_WELCOME_PROMOTION_ID', next.id);
      vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION', String(next.version));
      await newsletter.update(actor, opt(true, 2), 'fixture-welcome-rejoin');
      expect(await db.coupon.count({ where: { customerId: customer.id } })).toBe(1);
      expect(await db.coupon.count({ where: { promotionId: next.id } })).toBe(0);
      expect((await newsletter.me(actor)).welcomeCoupon).toBeNull();
      expect(await db.promotion.findUnique({ where: { id: promotion.id }, select: { usedCount: true } })).toEqual({ usedCount: 0 });
      expect(await db.promotionRedemption.count({ where: { promotionId: promotion.id } })).toBe(0);
      expect(await db.newsletterDelivery.count({ where: { userId: actor } })).toBe(0);
      // A changed commercial revision must not issue to an otherwise eligible
      // account. Consent itself remains available and is not rolled back.
      const otherPreview = (await newsletter.me(actors[2]!)).welcomeCoupon;
      expect(otherPreview).toMatchObject({ status: 'AVAILABLE', code: null });
      await db.promotion.update({ where: { id: next.id }, data: { amount: 2000n, version: { increment: 1 } } });
      await expect(newsletter.update(actors[2]!, { ...opt(true), expectedWelcomeOfferRevision: otherPreview!.offerRevision }, 'fixture-welcome-stale-terms')).rejects.toMatchObject({ status: 409 });
      expect((await newsletter.me(actors[2]!)).channels.sms.enabled).toBe(false);
      await newsletter.update(actors[2]!, opt(true), 'fixture-welcome-unapproved-edit');
      expect((await newsletter.me(actors[2]!)).channels.sms.enabled).toBe(true);
      expect(await db.coupon.count({ where: { customerId: other.id, welcomePromotionVersion: { not: null } } })).toBe(0);
      expect((await newsletter.me(actors[2]!)).welcomeCoupon).toBeNull();
      // Consent issuance never uses the provider, even in the approved test fixture.
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
      vi.unstubAllEnvs();
      state.ready = false;
    }
  }, 30_000);
  it('atomically queues welcome SMS once and checks current consent and promotion before provider dispatch', async () => {
    const recipient = actors[5]!, withdrawn = actors[6]!, stale = actors[7]!;
    const promo = await db.promotion.create({ data: {
      name: 'Isolated SMS welcome fixture', mode: 'COUPON', kind: 'FIXED_CART', amount: 1000n,
      maxRedemptions: 10, perCustomerLimit: 1, endsAt: new Date(Date.now() + 600_000),
    } });
    welcomePromotionIds.push(promo.id);
    const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send')
      .mockResolvedValue({ status: 'SUBMITTED', providerMessageId: '10002', providerPackId: '00000000-0000-4000-8000-000000000002' });
    send.mockClear();
    state.ready = true;
    for (const [k,v] of Object.entries({
      NEWSLETTER_WELCOME_COUPON_ENABLED: 'true', NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED: 'true',
      NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION: NEWSLETTER_CONSENT_VERSION,
      NEWSLETTER_WELCOME_PROMOTION_ID: promo.id, NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION: String(promo.version),
      NEWSLETTER_WELCOME_SMS_ENABLED: 'true', NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION: NEWSLETTER_CONSENT_VERSION,
      NEWSLETTER_SMS_REPORT_ENABLED: 'false',
    })) vi.stubEnv(k,v);
    const opt = (enabled: boolean, expectedGeneration = 0) => ({ channel: 'SMS' as const, enabled,
      consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration });
    try {
      const first = await newsletter.update(recipient!, opt(true), 'fixture-welcome-sms');
      await newsletter.update(recipient!, opt(true), 'fixture-welcome-sms');
      const code = first.welcomeCoupon!.code!;
      const deliveries = await db.newsletterDelivery.findMany({ where: { userId: recipient } });
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]).toMatchObject({ status: 'PENDING', consentGeneration: 1, content: 'هدیه عضویت خبرنامه' });
      expect(deliveries[0]!.sourceKey).toMatch(/^newsletter-welcome:/u);
      expect(deliveries[0]!.content).not.toContain(code);
      expect(send).not.toHaveBeenCalled();
      await Promise.all([queue.dispatch(), queue.dispatch()]);
      await queue.dispatch();
      expect(send).toHaveBeenCalledTimes(1);
      const mobile = (await db.user.findUniqueOrThrow({ where: { id: recipient } })).mobile;
      expect(send.mock.calls[0]![0]).toBe(mobile);
      expect(send.mock.calls[0]![1]).toContain(code);
      expect(send.mock.calls[0]![1]).toMatch(/unsubscribe#[A-Za-z0-9_-]{43}$/u);
      expect(await db.newsletterDelivery.findUnique({ where: { id: deliveries[0]!.id } })).toMatchObject({ status: 'SUBMITTED', content: 'هدیه عضویت خبرنامه' });
      await newsletter.update(withdrawn!, opt(true), 'fixture-welcome-sms-withdrawn');
      await newsletter.update(withdrawn!, opt(false), 'fixture-welcome-sms-withdraw');
      await newsletter.update(withdrawn!, opt(true, 2), 'fixture-welcome-sms-rejoin');
      expect(await db.newsletterDelivery.count({ where: { userId: withdrawn } })).toBe(1);
      await newsletter.update(stale!, opt(true), 'fixture-welcome-sms-stale');
      await db.promotion.update({ where: { id: promo.id }, data: { amount: 2000n, version: { increment: 1 } } });
      await queue.dispatch();
      expect(send).toHaveBeenCalledTimes(1);
      expect(await db.newsletterDelivery.findFirst({ where: { userId: withdrawn } })).toMatchObject({ status: 'SUPPRESSED', resultReason: 'CONSENT_REVOKED' });
      expect(await db.newsletterDelivery.findFirst({ where: { userId: stale } })).toMatchObject({ status: 'SUPPRESSED', resultReason: 'SOURCE_CHANGED' });
      expect(await db.promotionRedemption.count({ where: { promotionId: promo.id } })).toBe(0);
      expect(await db.promotion.findUnique({ where: { id: promo.id }, select: { usedCount: true } })).toEqual({ usedCount: 0 });
    } finally {
      send.mockRestore();
      vi.unstubAllEnvs();
      state.ready = false;
    }
  }, 30_000);

  it('keeps valid pending campaigns through quiet hours and never replays pre-commission or disabled automatic sources', async () => {
    state.ready = true;
    state.window = false;
    state.autoCutoff = null;
    const now = new Date();
    const cutoff = new Date(now.getTime() - 1000);
    state.campaignCutoff = cutoff;
    const userId = actors[8]!;
    try {
      const preference = await newsletter.update(userId, { channel: 'SMS', enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION,
        expectedGeneration: 0 }, 'fixture-quiet-commission');
      const consentGeneration = preference.channels.sms.generation;
      const expiresAt = new Date(now.getTime() + 60_000);
      await db.$transaction(tx => queue.queueAlerts(tx, [{
        userId, sourceKey: 'commerce-watch:STOCK:fixture:commission-paused', watchCreatedAt: new Date(), text: 'خبر',
      }], new Date()));
      expect(await db.newsletterDelivery.count({ where: { userId } })).toBe(0);
      const past = new Date(cutoff.getTime() - 1000);
      const makeCampaign = async (createdAt: Date, title: string) => {
        const row = await db.inboxCampaign.create({ data: { title, body: 'خبر', channel: 'SMS', segment: 'ALL',
          createdAt, startsAt: createdAt, endsAt: expiresAt, maxRecipients: 1, budgetIrr: 1200, audienceCompletedAt: now } });
        campaignIds.push(row.id);
        await db.newsletterDelivery.create({ data: { userId, channel: 'SMS', sourceKey: `newsletter-campaign:${row.id}`, campaignId: row.id,
          consentGeneration, content: 'خبر', expiresAt, createdAt } });
        return row.id;
      };
      const earlier = await makeCampaign(past, 'Previously unapproved');
      const current = await makeCampaign(new Date(), 'Authorized fixture');
      const automatic = await db.newsletterDelivery.create({ data: { userId, channel: 'SMS', sourceKey: 'commerce-watch:STOCK:v:paused',
        consentGeneration, content: 'خبر', expiresAt } });
      const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send').mockResolvedValue({
        status: 'SUBMITTED', providerMessageId: 'fixture-only', providerPackId: '00000000-0000-4000-8000-000000000001',
      });
      await queue.dispatch(new Date());
      expect(send).not.toHaveBeenCalled();
      expect(await db.newsletterDelivery.count({ where: { userId, status: 'PENDING' } })).toBe(3);
      state.window = true;
      await queue.dispatch(new Date());
      expect(send).toHaveBeenCalledOnce();
      expect(await db.newsletterDelivery.findFirst({ where: { campaignId: current } })).toMatchObject({ status: 'SUBMITTED' });
      expect(await db.newsletterDelivery.findFirst({ where: { campaignId: earlier } })).toMatchObject({ status: 'PENDING', claimedAt: null });
      expect(await db.newsletterDelivery.findUnique({ where: { id: automatic.id } })).toMatchObject({ status: 'PENDING', claimedAt: null });
    } finally {
      state.ready = false; state.window = true; state.autoCutoff = new Date(0); state.campaignCutoff = new Date(0);
    }
  });
});
