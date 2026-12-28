import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewsletterService, newsletterConsentIsCurrent, newsletterVerifiedIdentity } from './newsletter.service';
import { NEWSLETTER_CONSENT_VERSION, NEWSLETTER_SMS_FOOTER, newsletterSmsPolicy } from './newsletter-policy';
import { REVIEW_INVITATION_CONSENT_VERSION } from './review-invitation-policy';
import { composeNewsletterSms } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';

const optOutToken = 'A'.repeat(43);
const now = new Date('2026-12-25T12:00:00.000Z');
const target = { mobile: '+989120000000', isMobileVerified: true, mobileVerifiedAt: now,
  mobileMatchesCustomer: true, email: 'fixture@example.invalid', isEmailVerified: false, emailVerifiedAt: null };
const policyEnv = { NODE_ENV: 'production', NEWSLETTER_SMS_ENABLED: 'true', NEWSLETTER_SMS_APPROVED_POLICY_VERSION: NEWSLETTER_CONSENT_VERSION,
  NEWSLETTER_SMS_API_KEY: 'fixture-key', NEWSLETTER_SMS_LINE_NUMBER: '3000000000',
  NEWSLETTER_SMS_MAX_RECIPIENTS: '20', NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '1500',
  NEWSLETTER_SMS_DAILY_MAX_SENDS: '40', NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '24' };
const policy = newsletterSmsPolicy(policyEnv)!;

function harness() {
  let consent: { userId: string; channel: 'SMS'; optedInAt: Date | null; verifiedAt: Date | null; consentVersion: string; version: number } | null = null;
  let review: { userId: string; version: number; optedInAt: Date | null; newsletterGeneration: number; policyVersion: string } | null = null;
  const db = {
    user: { findFirst: vi.fn().mockResolvedValue(target) },
    customer: { findFirst: vi.fn().mockResolvedValue({ mobile: target.mobile, id: 'customer-fixture' }) },
    promotion: { findUnique: vi.fn().mockResolvedValue({
      id: 'test-promotion', version: 1, mode: 'COUPON', kind: 'FIXED_CART', isActive: true,
      customerId: null, tradeOnly: false, startsAt: null, endsAt: new Date('2099-01-01T00:00:00Z'),
      maxRedemptions: 5, usedCount: 0, perCustomerLimit: 1, percentBp: null, amount: 1000n, firstPurchaseOnly: false, minOrder: null, maxOrder: null, maxDiscount: null, stackable: false, _count: { targets: 0 }, shippingGeography: null, shippingMethodCode: null, shippingMinimumQuantity: null,
    }) },
    order: { count: vi.fn().mockResolvedValue(0) },
    promotionRedemption: { count: vi.fn().mockResolvedValue(0) },
    coupon: {
      findUnique: vi.fn().mockResolvedValue(null),
      createMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'coupon-fixture' }),
    },
    reviewInvitationConsent: {
      findUnique: vi.fn(async () => review),
      upsert: vi.fn(async (args: { create: NonNullable<typeof review>; update: Partial<NonNullable<typeof review>> }) => {
        review = review ? { ...review, ...args.update, version: review.version + 1 } : { ...args.create, version: 1 };
        return review;
      }),
    },
    newsletterConsent: {
      findMany: vi.fn(async () => consent ? [consent] : []),
      findUnique: vi.fn(async () => consent),
      upsert: vi.fn(async (args: { create: NonNullable<typeof consent>; update: Partial<NonNullable<typeof consent>> }) => {
        consent = consent ? { ...consent, ...args.update, version: consent.version + 1 } : { ...args.create, version: 1 };
        return consent;
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ channel: 'SMS', count: 1n }]),
  };
  const records = { run: async (req: { execute: (tx: typeof db) => Promise<unknown> }) => req.execute(db) };
  const audit = { record: vi.fn() };
  const service = new NewsletterService({ ...db, $transaction: async (fn: (tx: typeof db) => Promise<unknown>) => fn(db) } as never, records as never, audit as never);
  return { service, db, audit };
}

describe('verified newsletter policy and consent', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('requires independently approved production line, tariff cap, key and explicit channel', () => {
    expect(newsletterSmsPolicy({ NODE_ENV: 'production', SMS_IR_API_KEY: 'otp-only' })).toBeNull();
    expect(policy).toMatchObject({ maxRecipients: 20, maxCostPerSendIrr: 1500, dailyMaxSends: 40 });
    for (const [key, value] of Object.entries({ NODE_ENV: 'test', NEWSLETTER_SMS_LINE_NUMBER: 'bad', NEWSLETTER_SMS_ENABLED: 'false', NEWSLETTER_SMS_API_KEY: 'bad key', NEWSLETTER_SMS_APPROVED_POLICY_VERSION: 'old', NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '0', NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '0', NEWSLETTER_SMS_DAILY_MAX_SENDS: '1001' })) {
      expect(newsletterSmsPolicy({ ...policyEnv, [key]: value })).toBeNull();
    }
  });
  it('binds to verified account identity, not a new arbitrary submitted address', () => {
    expect(newsletterVerifiedIdentity(target, 'SMS')).toEqual({ destination: target.mobile, verifiedAt: now });
    expect(newsletterVerifiedIdentity({ ...target, mobileMatchesCustomer: false }, 'SMS')).toBeNull();
    expect(newsletterVerifiedIdentity({ ...target, isMobileVerified: false }, 'SMS')).toBeNull();
    expect(newsletterVerifiedIdentity(target, 'EMAIL')).toBeNull();
    const current = { optedInAt: now, verifiedAt: now, consentVersion: NEWSLETTER_CONSENT_VERSION };
    expect(newsletterConsentIsCurrent(current, now)).toBe(true);
    expect(newsletterConsentIsCurrent(current, new Date(now.getTime() + 1))).toBe(false);
    expect(newsletterConsentIsCurrent({ ...current, consentVersion: 'old' }, now)).toBe(false);
    expect(newsletterConsentIsCurrent({ ...current, optedInAt: null }, now)).toBe(false);
  });
  it('fails closed, never reports fake SMS or email success, audits only effective changes, allows withdrawal while disabled', async () => {
    const { service, db, audit } = harness();
    const input = { channel: 'SMS' as const, enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration: 0 };
    expect(service.status().channels).toEqual({ sms: false, email: false });
    await expect(service.update('account', input, 'fixture-subscribe')).rejects.toMatchObject({ status: 409 });
    for (const [key, value] of Object.entries(policyEnv)) vi.stubEnv(key, value);
    await expect(service.update('account', { ...input, consentVersion: 'old' }, 'fixture-stale')).rejects.toMatchObject({ status: 409 });
    await expect(service.update('account', { ...input, channel: 'EMAIL' }, 'fixture-email')).rejects.toMatchObject({ status: 409 });
    await expect(service.update('account', input, 'fixture-subscribe')).resolves.toMatchObject({ channels: { sms: { enabled: true } } });
    await service.update('account', { ...input, expectedGeneration: 1 }, 'fixture-repeated');
    expect(audit.record).toHaveBeenCalledTimes(1);
    vi.stubEnv('NEWSLETTER_SMS_ENABLED', 'false');
    await expect(service.update('account', { ...input, enabled: false }, 'fixture-withdraw')).resolves.toMatchObject({ channels: { sms: { enabled: false, available: false } } });
    expect(db.newsletterConsent.upsert).toHaveBeenCalledTimes(2);
    vi.stubEnv('NEWSLETTER_SMS_ENABLED', 'true');
    await expect(service.update('account', input, 'fixture-old-opt-in-expired')).rejects.toMatchObject({ status: 409 });
    expect((await service.me('account')).channels.sms).toMatchObject({ generation: 2, enabled: false });
    expect(audit.record).toHaveBeenCalledTimes(2);
    vi.stubEnv('NEWSLETTER_SMS_ENABLED', 'false');
    db.$queryRaw.mockResolvedValueOnce([{channel:'SMS',count:1n}]).mockResolvedValueOnce([{submitted:0,dispatchUnknown:0,dispatchFailed:0,handsetDelivered:0,handsetNotDelivered:0,carrierPending:0,reportUnknown:0,providerCostCount:0,providerCostTotal:null}]);
    expect(await service.admin()).toMatchObject({ channels: { sms: { subscribed: 1, available: false, alertReport:{reportEnabled:false,providerCostTotal:null} }, email: { subscribed: 0 } } });
  });
  it('reports the independent marketing receipt readiness only with a commissioned policy and enabled collector',async()=>{
    const {service,db}=harness();
    const summary={submitted:1,dispatchUnknown:0,dispatchFailed:0,handsetDelivered:1,handsetNotDelivered:0,carrierPending:0,reportUnknown:0,providerCostCount:1,providerCostTotal:'1.25'};
    for (const [key,value] of Object.entries(policyEnv)) vi.stubEnv(key,value);
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','true');
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([summary]);
    expect(await service.admin()).toMatchObject({channels:{sms:{available:false,alertReport:{...summary,reportEnabled:true}}}});
    expect(service.status().channels.sms).toBe(true); // membership is independent
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_ENABLED','true');
    vi.stubEnv('NEWSLETTER_SMS_CAMPAIGNS_NOT_BEFORE','2026-01-01T00:00:00.000Z');
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','false');
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([summary]);
    expect(await service.admin()).toMatchObject({channels:{sms:{available:true,alertReport:{...summary,reportEnabled:false}}}});
  });
  it('reports approved welcome SMS readiness separately from account-only offer approval', async () => {
    const { service, db, audit } = harness();
    for (const [key, value] of Object.entries(policyEnv)) vi.stubEnv(key, value);
    vi.stubEnv('NEWSLETTER_WELCOME_COUPON_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION', NEWSLETTER_CONSENT_VERSION);
    vi.stubEnv('NEWSLETTER_WELCOME_PROMOTION_ID', 'test-promotion');
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION', '1');
    vi.stubEnv('NEWSLETTER_WELCOME_SMS_ENABLED', 'false');
    const report = { submitted: 0, dispatchUnknown: 0, dispatchFailed: 0, handsetDelivered: 0,
      handsetNotDelivered: 0, carrierPending: 0, reportUnknown: 0, providerCostCount: 0, providerCostTotal: null };
    const admin = async () => {
      db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([report]);
      return service.admin();
    };
    expect((await admin()).welcomeCoupon).toEqual({ ready: true, blockingReason: null, smsDeliveryReady: false });
    vi.stubEnv('NEWSLETTER_WELCOME_SMS_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION', 'old');
    expect((await admin()).welcomeCoupon).toEqual({ ready: true, blockingReason: null, smsDeliveryReady: false });
    vi.stubEnv('NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION', NEWSLETTER_CONSENT_VERSION);
    expect((await admin()).welcomeCoupon).toEqual({ ready: true, blockingReason: null, smsDeliveryReady: true });
    db.promotion.findUnique.mockResolvedValueOnce(null);
    expect((await admin()).welcomeCoupon).toEqual({ ready: false, blockingReason: 'PROMOTION_UNAVAILABLE', smsDeliveryReady: false });
    expect(db.coupon.createMany).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('issues a customer-bound welcome offer only on a fresh approved verified SMS opt-in', async () => {
    const { service, db, audit } = harness();
    for (const [key, value] of Object.entries(policyEnv)) vi.stubEnv(key, value);
    vi.stubEnv('NEWSLETTER_WELCOME_COUPON_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION', NEWSLETTER_CONSENT_VERSION);
    vi.stubEnv('NEWSLETTER_WELCOME_PROMOTION_ID', 'test-promotion');
    vi.stubEnv('NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION', '1');
    const input = { channel: 'SMS' as const, enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration: 0 };
    await service.update('account', input, 'fixture-welcome');
    expect(db.coupon.createMany).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
      action: 'newsletter.welcome.issued', entityType: 'Coupon', entityId: 'coupon-fixture',
      after: { promotionId: 'test-promotion' },
    }), db);
    await service.update('account', { ...input, expectedGeneration: 1 }, 'fixture-repeat');
    expect(db.coupon.createMany).toHaveBeenCalledTimes(1);
    await service.update('account', { ...input, enabled: false }, 'fixture-withdraw');
    expect(db.coupon.createMany).toHaveBeenCalledTimes(1);
    await expect(service.update('account', input, 'fixture-stale-after-withdraw')).rejects.toMatchObject({ status: 409 });
    expect(db.coupon.createMany).toHaveBeenCalledTimes(1);
    await service.update('account', { ...input, expectedGeneration: 2 }, 'fixture-rejoin');
    expect(db.coupon.createMany).toHaveBeenCalledTimes(2);
    expect(db.coupon.findUniqueOrThrow).toHaveBeenCalledTimes(1);
  });
  it('writes a withdrawal tombstone even before any opt-in, preventing a delayed first grant', async () => {
    const { service } = harness();
    for (const [key, value] of Object.entries(policyEnv)) vi.stubEnv(key, value);
    const input = { channel: 'SMS' as const, enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration: 0 };
    await expect(service.update('account', { ...input, enabled: false }, 'fixture-preempt')).resolves.toMatchObject({ channels: { sms: { generation: 1, enabled: false } } });
    await expect(service.update('account', input, 'fixture-delayed')).rejects.toMatchObject({ status: 409 });
    await expect(service.update('account', { ...input, expectedGeneration: undefined }, 'fixture-missing-generation')).rejects.toMatchObject({ status: 400 });
  });
  it('rejects inactive customer and mismatched phone, appends unsubscribe link, bounds text', async () => {
    const { service, db } = harness();
    db.customer.findFirst.mockResolvedValueOnce(null);
    await expect(service.me('account')).rejects.toMatchObject({ status: 403 });
    for (const [key, value] of Object.entries(policyEnv)) vi.stubEnv(key, value);
    db.customer.findFirst.mockResolvedValueOnce({ mobile: '+989130000000' });
    await expect(service.update('account', { channel: 'SMS', enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration: 0 }, 'fixture-mismatch')).rejects.toMatchObject({ status: 409 });
    expect(composeNewsletterSms(' خبر ', optOutToken)).toEqual('خبر' + NEWSLETTER_SMS_FOOTER + optOutToken);
    expect(() => composeNewsletterSms('x'.repeat(200), optOutToken)).toThrow();
    expect(() => composeNewsletterSms('x\ty', optOutToken)).toThrow();
  });
});

describe('SMS.ir free-form line adapter', () => {
  const packId = 'd5b1af32-c14c-45a7-87d3-8d63eb04f345';
  const body = composeNewsletterSms('خبر', optOutToken);
  it('sends exactly one approved line recipient, uses header auth, accepts only explicit message evidence', async () => {
    const fetcher = vi.fn(async () => Response.json({ status: 1, data: { messageIds: [123], packId } }));
    await expect(new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z')).send(target.mobile, body)).resolves.toEqual({ status: 'SUBMITTED', providerMessageId: '123', providerPackId: packId });
    expect(fetcher).toHaveBeenCalledWith('https://api.sms.ir/v1/send/bulk', expect.objectContaining({
      method: 'POST', redirect: 'error',
      headers: expect.objectContaining({ 'x-api-key': 'fixture-key' }),
      body: JSON.stringify({ lineNumber: 3000000000, messageText: body, mobiles: ['9120000000'], sendDateTime: null }),
    }));
  });
  it.each([0, null])('never reports unconfirmed message ID %j as sent', async messageId => {
    const fetcher = vi.fn(async () => Response.json({ status: 1, data: { messageIds: [messageId], packId } }));
    await expect(new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z')).send(target.mobile, body)).resolves.toMatchObject({ status: 'UNKNOWN' });
  });
  it.each([408, 429, 500, 502])('never retries ambiguous HTTP %d', async status => {
    const fetcher = vi.fn(async () => Response.json({}, { status }));
    await expect(new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z')).send(target.mobile, body)).resolves.toMatchObject({ status: 'UNKNOWN' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid identity before network, safely handles provider rejects and malformed/oversize successes', async () => {
    const fetcher = vi.fn<(_url: string, _init: RequestInit) => Promise<Response>>();
    const provider = new NewsletterSmsProvider(policy, fetcher, () => new Date('2026-12-27T08:00:00.000Z'));
    await expect(provider.send('09000000000', body)).resolves.toMatchObject({ status: 'FAILED' });
    expect(fetcher).not.toHaveBeenCalled();
    for (const response of [Response.json({ status: 1, data: { messageIds: [] } }), new Response('not-json'), new Response('a'.repeat(33000))]) {
      fetcher.mockResolvedValueOnce(response);
      await expect(provider.send(target.mobile, body)).resolves.toMatchObject({ status: 'UNKNOWN' });
    }
    fetcher.mockResolvedValueOnce(Response.json({ status: 102, data: { messageIds: [123], packId } }, { status: 403 }));
    await expect(provider.send(target.mobile, body)).resolves.toMatchObject({ status: 'UNKNOWN' });
    fetcher.mockResolvedValueOnce(Response.json({ status: 102 }));
    await expect(provider.send(target.mobile, body)).resolves.toMatchObject({ status: 'FAILED' });
    fetcher.mockRejectedValueOnce(new Error('network unavailable'));
    await expect(provider.send(target.mobile, body)).resolves.toMatchObject({ status: 'UNKNOWN' });
  });
});

describe('review invitation consent is purpose-bound', () => {
  afterEach(() => vi.unstubAllEnvs());
  function ready() {
    for (const [name, value] of Object.entries({ ...policyEnv, NEWSLETTER_REVIEW_INVITATIONS_ENABLED: 'true',
      NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION: REVIEW_INVITATION_CONSENT_VERSION,
      NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE: '2026-01-01T00:00:00.000Z' })) vi.stubEnv(name, value);
  }
  const memberOpt = (enabled: boolean, expectedGeneration = 0) => ({ channel: 'SMS' as const, enabled, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration });
  const input = { enabled: true, consentVersion: REVIEW_INVITATION_CONSENT_VERSION, expectedGeneration: 0, expectedNewsletterGeneration: 1 };
  it('never treats ordinary verified newsletter consent as review consent, rejects inactive scope and stale replay, permits independent withdrawal', async () => {
    ready();
    const { service, db, audit } = harness();
    expect(await service.reviewInvitationPreference('u')).toMatchObject({ enabled: false, available: false, generation: 0, newsletterGeneration: 0 });
    await expect(service.updateReviewInvitation('u', { ...input, expectedNewsletterGeneration: 0 }, 'fixture-key')).rejects.toMatchObject({ status: 409 });
    await service.update('u', memberOpt(true), 'fixture-membership');
    expect((await service.me('u')).reviewInvitations).toMatchObject({ enabled: false, available: true, generation: 0 });
    for (const bad of [{ ...input, expectedGeneration: undefined }, { ...input, expectedGeneration: -1 }, { ...input, expectedNewsletterGeneration: 2 ** 31 }]) {
      await expect(service.updateReviewInvitation('u', bad, 'fixture-key')).rejects.toMatchObject({ status: 400 });
    }
    await expect(service.updateReviewInvitation('u', { ...input, consentVersion: 'old' }, 'fixture-key')).rejects.toMatchObject({ status: 409 });
    expect(await service.updateReviewInvitation('u', input, 'fixture-grant')).toMatchObject({ enabled: true, generation: 1 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'newsletter.review-invitations.updated' }), db);
    expect(await service.updateReviewInvitation('u', { ...input, expectedGeneration: 1 }, 'fixture-already-enabled')).toMatchObject({ enabled: true, generation: 1 });
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_ENABLED', 'false');
    expect((await service.me('u')).reviewInvitations).toMatchObject({ enabled: true, available: false });
    expect(await service.updateReviewInvitation('u', { enabled: false, consentVersion: 'old' }, 'fixture-revoke')).toMatchObject({ enabled: false, generation: 2 });
    expect((await service.me('u')).channels.sms.enabled).toBe(true);
    await expect(service.updateReviewInvitation('u', input, 'fixture-stale')).rejects.toMatchObject({ status: 409 });
    expect(db.reviewInvitationConsent.upsert).toHaveBeenCalledTimes(2);
  });
  it('cannot revive a review grant after global newsletter withdrawal/re-enrollment', async () => {
    ready(); const { service } = harness();
    await service.update('u', memberOpt(true), 'fixture-membership');
    await service.updateReviewInvitation('u', input, 'fixture-grant');
    await service.update('u', memberOpt(false), 'fixture-withdrawal');
    expect(await service.reviewInvitationPreference('u')).toMatchObject({ enabled: false, available: false });
    await service.update('u', memberOpt(true, 2), 'fixture-new-membership');
    expect(await service.reviewInvitationPreference('u')).toMatchObject({ enabled: false, available: true, newsletterGeneration: 3 });
    await expect(service.updateReviewInvitation('u', { ...input, expectedGeneration: 1 }, 'fixture-replay')).rejects.toMatchObject({ status: 409 });
    expect(await service.updateReviewInvitation('u', { ...input, expectedGeneration: 1, expectedNewsletterGeneration: 3 }, 'fixture-new-grant')).toMatchObject({ enabled: true, generation: 2 });
  });
});
