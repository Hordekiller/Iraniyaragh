import { NewsletterUnsubscribeService } from './newsletter-unsubscribe.service';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { NewsletterService } from './newsletter.service';
import { NewsletterDeliveryService } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { InboxCampaignsService } from './inbox-campaigns.service';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';

const state = vi.hoisted(() => ({ ready: true }));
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
  const actors = ['subscriber', 'revoked', 'never', 'uncertain'].map(name => `newsletter-fixture-${suffix}-${name}`);
  const campaignIds: string[] = [];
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
      { userId: revoked, sourceKey: 'commerce-watch:fixture-revoked', text: 'خبر' },
      { userId: never, sourceKey: 'commerce-watch:fixture-never', text: 'خبر' },
    ], now));
    expect(await db.newsletterDelivery.count({ where: { userId: subscriber, sourceKey: 'commerce-cart:legacy:1' } })).toBe(0);
    await newsletter.update(revoked, opt(false), 'fixture-withdraw');
    // Simulate retired generic idempotency records: a replay cannot resurrect consent.
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: revoked, scope: 'newsletter.consent' } });
    await expect(newsletter.update(revoked, opt(true), 'fixture-revoked-opt')).rejects.toMatchObject({ status: 409 });
    await queue.dispatch(now);
    expect(send).not.toHaveBeenCalled();
    expect(await db.newsletterDelivery.findUnique({ where: { userId_channel_sourceKey: {
      userId: revoked, channel: 'SMS', sourceKey: 'commerce-watch:fixture-revoked',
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
    await db.$transaction(tx => queue.queueAlerts(tx, [{ userId: subscriber, sourceKey: 'fixture-repeat-frequency', text: 'خبر' }], start));
    await queue.dispatch(new Date(start.getTime() + 3000));
    expect(send).toHaveBeenCalledTimes(2);
    expect(await db.newsletterDelivery.findUnique({ where: { userId_channel_sourceKey: {
      userId: subscriber, channel: 'SMS', sourceKey: 'fixture-repeat-frequency',
    } } })).toMatchObject({ status: 'SUPPRESSED', resultReason: 'FREQUENCY_LIMIT' });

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
});
