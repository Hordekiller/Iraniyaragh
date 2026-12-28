import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewsletterDeliveryService, composeNewsletterSms } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { newsletterUnsubscribeTokenHash } from './newsletter-unsubscribe.service';
import { newsletterSmsPolicy, type NewsletterSmsPolicy } from './newsletter-policy';
import { newsletterAutomaticAlertCutoff, newsletterCampaignCutoff, newsletterSmsSendWindow } from './newsletter-sms-guard';
import { newsletterWelcomeSmsApproved, readNewsletterWelcomeSmsText } from './newsletter-welcome-coupon';

import { readReviewInvitationSmsText } from './review-invitation';

vi.mock('./review-invitation', () => ({ readReviewInvitationSmsText: vi.fn() }));
vi.mock('./newsletter-welcome-coupon', () => ({ newsletterWelcomeSmsApproved: vi.fn(), readNewsletterWelcomeSmsText: vi.fn() }));
vi.mock('./newsletter-sms-guard', async original => ({
  ...await original<typeof import('./newsletter-sms-guard')>(),
  newsletterAutomaticAlertCutoff: vi.fn(), newsletterCampaignCutoff: vi.fn(), newsletterSmsSendWindow: vi.fn(),
}));

vi.mock('./newsletter-policy', async original => ({
  ...await original<typeof import('./newsletter-policy')>(),
  newsletterSmsPolicy: vi.fn(),
}));

const policy: NewsletterSmsPolicy = { apiKey: 'test-only', lineNumber: 123, timeoutMs: 500,
  maxRecipients: 10, maxCostPerSendIrr: 100, dailyMaxSends: 25, minIntervalHours: 24 };
const now = new Date();
const eligible = { userId: 'user', version: 2, optedInAt: new Date(0), mobile: '+989120000000' };
const campaign = { id: 'campaign', createdAt: now, maxRecipients: 10, budgetIrr: 1000, lastUserId: null, startsAt: now,
  endsAt: new Date(now.getTime() + 60000), body: 'خبر', segment: 'ALL', cancelledAt: null, completedAt: null };
const row = { id: 'delivery', userId: 'user', campaignId: null, sourceKey: 'commerce-watch:STOCK:v1:w1',
  content: 'خبر', consentGeneration: 2, createdAt: now };

function harness() {
  const db = {
    newsletterDelivery: {
      updateMany: vi.fn(), createMany: vi.fn(), count: vi.fn().mockResolvedValue(0),
      update: vi.fn(async ({ data }) => ({ ...row, ...data })), findFirst: vi.fn().mockResolvedValue({ id: row.id }),
      aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 }, _sum: { estimatedMaxCostIrr: null } }),
    }, inboxCampaign: { update: vi.fn() },
    commerceAlertSettings: { findUnique: vi.fn().mockResolvedValue({ stockEnabled: true, priceEnabled: true }) },
    $queryRaw: vi.fn().mockResolvedValue([]), $executeRaw: vi.fn(),
  };
  const prisma = { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) };
  const service = new NewsletterDeliveryService(prisma as never);
  const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send').mockResolvedValue({ status: 'SUBMITTED', providerMessageId: '123', providerPackId: 'pack' });
  return { db, service, send };
}

describe('CRM SMS delivery guards', () => {
  beforeEach(() => {
    vi.mocked(newsletterSmsPolicy).mockReturnValue(policy);
    vi.mocked(newsletterAutomaticAlertCutoff).mockReturnValue(new Date(0));
    vi.mocked(newsletterCampaignCutoff).mockReturnValue(new Date(0));
    vi.mocked(newsletterSmsSendWindow).mockReturnValue(true);
    vi.mocked(newsletterWelcomeSmsApproved).mockReturnValue(true);
  });
  afterEach(() => vi.unstubAllEnvs());
  it('enrolls only newly submitted marketing dispatches when report collection is enabled, without retrying a send', async () => {
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','true');
    const {db,service,send}=harness();
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]);
    db.$executeRaw.mockResolvedValue(0); // no report lease or provider read
    await service.dispatch(now);
    expect(send).toHaveBeenCalledOnce();
    const queries=db.$executeRaw.mock.calls.map(args=>String(args[0]));
    expect(queries.some(sql=>sql.includes("\"reportState\"='accepted'")&&sql.includes('"reportLineNumber"'))).toBe(true);
    expect(queries.some(sql=>sql.includes("marketing-dlr"))).toBe(true);
    expect(db.newsletterDelivery.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'SUBMITTED'})}));
  });
  it('does not request a marketing report lease if the provider policy is disabled',async()=>{
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED','true');
    vi.mocked(newsletterSmsPolicy).mockReturnValue(null);
    const {db,service,send}=harness();
    await service.dispatch(now);
    expect(send).not.toHaveBeenCalled();
    expect(db.$executeRaw.mock.calls.some(args=>String(args[0]).includes('marketing-dlr'))).toBe(false);
  });
  it('requires cart activity strictly after the current SMS opt-in', async () => {
    const { db, service } = harness();
    db.$queryRaw.mockResolvedValueOnce([{ ...eligible, optedInAt: new Date(2000) }]);
    await service.queueAlerts(db as never, [undefined, 1999, 2000, 2001].map(time => ({
      userId: eligible.userId, sourceKey: `commerce-cart:cart:${time}`, text: 'خبر',
      cartUpdatedAt: time === undefined ? undefined : new Date(time),
    })), now);
    expect(db.newsletterDelivery.createMany).toHaveBeenCalledWith({
      skipDuplicates: true, data: [expect.objectContaining({ sourceKey: 'commerce-cart:cart:2001' })],
    });
  });
  it('queues only eligible current consent and suppresses a withdrawn watch', async () => {
    const { db, service, send } = harness();
    const candidate = { userId: 'user', sourceKey: row.sourceKey, text: 'خبر', watchCreatedAt: now };
    await service.queueAlerts(db as never, [], now);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    vi.mocked(newsletterSmsPolicy).mockReturnValueOnce(null);
    await service.queueAlerts(db as never, [candidate], now);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    await service.queueAlerts(db as never, [candidate], now);
    expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
    db.$queryRaw.mockResolvedValueOnce([eligible]);
    await service.queueAlerts(db as never, [candidate, { ...candidate, userId: 'other' }], now);
    expect(db.newsletterDelivery.createMany).toHaveBeenCalledWith({ skipDuplicates: true, data: [
      { userId: 'user', sourceKey: row.sourceKey, channel: 'SMS', content: 'خبر', consentGeneration: 2, expiresAt: new Date(now.getTime() + 3600000) },
    ] });
    await service.suppressWatch(db as never, 'user', 'v1', 'STOCK');
    expect(db.newsletterDelivery.updateMany).toHaveBeenCalledWith({ where: { userId: 'user', channel: 'SMS', status: 'PENDING', sourceKey: { startsWith: 'commerce-watch:STOCK:v1:' } },
      data: { status: 'SUPPRESSED', completedAt: expect.any(Date), resultReason: 'SOURCE_CHANGED' } });
    expect(send).not.toHaveBeenCalled();
    expect(() => composeNewsletterSms('خبر', 'invalid')).toThrow('Missing newsletter opt-out token.');
  });

  it.each([
    { campaign, count: 10, recipients: [] },
    { campaign: { ...campaign, maxRecipients: null, budgetIrr: null, lastUserId: 'previous' }, count: 0, recipients: [] },
    { campaign: { ...campaign, lastUserId: 'prior' }, count: 0, recipients: [] },
    { campaign, count: 8, recipients: [eligible, { ...eligible, userId: 'other' }] },
    { campaign: { ...campaign, maxRecipients: 200, budgetIrr: 20000 }, count: 0, recipients: Array.from({length: 100}, (_, i) => ({...eligible,userId: 'u'+i})) },
  ])('bounds campaign audience and preserves cursor %#', async ({ campaign: current, count, recipients }) => {
    const { db, service, send } = harness();
    vi.mocked(newsletterSmsPolicy).mockReturnValue({ ...policy, maxRecipients: 200 });
    db.$queryRaw.mockResolvedValueOnce([current]).mockResolvedValueOnce(recipients);
    db.newsletterDelivery.count.mockResolvedValueOnce(count).mockResolvedValue(25);
    await service.dispatch(now);
    const remaining = Math.min(200, current.maxRecipients ?? 0, Math.floor((current.budgetIrr ?? 0)/100))-count;
    if (remaining <= 0) {
      expect(db.inboxCampaign.update).toHaveBeenCalledWith({ where: { id: current.id }, data: { audienceCompletedAt: now } });
      expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
    } else {
      if (recipients.length) expect(db.newsletterDelivery.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true, data: expect.arrayContaining([expect.objectContaining({ userId: recipients[0].userId, campaignId: current.id })]) }));
      else expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
      expect(db.inboxCampaign.update).toHaveBeenCalledWith({ where: { id: current.id }, data: {
        lastUserId: recipients.at(-1)?.userId ?? current.lastUserId,
        ...(recipients.length < Math.min(remaining, 100) || recipients.length === remaining ? { audienceCompletedAt: now } : {}),
      } });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { source: 'commerce-watch:STOCK:v1:w1', settings: { stockEnabled: false, priceEnabled: true }, reason: 'SOURCE_CHANGED' },
    { source: 'commerce-watch:PRICE:v1:w1', settings: { stockEnabled: true, priceEnabled: false }, reason: 'SOURCE_CHANGED' },
    { source: 'commerce-watch:UNKNOWN:v1:w1', settings: { stockEnabled: true, priceEnabled: true }, reason: 'SOURCE_CHANGED' },
    { source: 'commerce-watch:STOCK::w1', settings: { stockEnabled: true, priceEnabled: true }, reason: 'SOURCE_CHANGED' },
    { source: 'commerce-watch:PRICE:v1:w1', settings: null, reason: 'SOURCE_CHANGED' },
    { source: 'commerce-cart:c1:2', current: [{ valid: false }], reason: 'SOURCE_CHANGED' },
    { source: 'commerce-cart:c1:2', current: [], reason: 'SOURCE_CHANGED' },
    { source: 'commerce-cart:c1:2', current: [{ valid: true }], reason: null },
    { source: 'commerce-watch:PRICE:v1:w1', settings: { stockEnabled: false, priceEnabled: true }, reason: null },
  ])('rechecks watch and cart source at dispatch %#', async ({ source, settings, current, reason }) => {
    const { db, service, send } = harness();
    const delivery = { ...row, sourceKey: source };
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([delivery]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]);
    if (source.startsWith('commerce-cart:')) db.$queryRaw.mockResolvedValueOnce(current);
    if (settings !== undefined) db.commerceAlertSettings.findUnique.mockResolvedValueOnce(settings);
    await service.dispatch(now);
    if (reason) {
      expect(db.newsletterDelivery.update).toHaveBeenCalledWith({ where: { id: row.id }, data: { status: 'SUPPRESSED', completedAt: now, resultReason: reason } });
      expect(send).not.toHaveBeenCalled();
    } else {
      expect(send).toHaveBeenCalledOnce();
      const token = send.mock.calls[0][1].split('#').at(-1)!;
      expect(db.newsletterDelivery.update).toHaveBeenCalledWith({ where: { id: row.id }, data: { status: 'DISPATCHING', claimedAt: now, estimatedMaxCostIrr: 100, unsubscribeTokenHash: newsletterUnsubscribeTokenHash(token) } });
    }
  });

  it.each([
    { current: [], used: null, reason: 'CAMPAIGN_UNAVAILABLE' },
    { current: [{...campaign,cancelledAt:now}], used: null, reason: 'CAMPAIGN_UNAVAILABLE' },
    { current: [{...campaign,completedAt:now}], used: null, reason: 'CAMPAIGN_UNAVAILABLE' },
    { current: [{...campaign,endsAt:now}], used: null, reason: 'CAMPAIGN_UNAVAILABLE' },
    { current: [campaign], used: {_count:{_all:10},_sum:{estimatedMaxCostIrr:1000}}, reason: 'CAMPAIGN_BUDGET' },
    { current: [campaign], used: {_count:{_all:1},_sum:{estimatedMaxCostIrr:950}}, reason: 'CAMPAIGN_BUDGET' },
    { current: [{...campaign,maxRecipients:null,budgetIrr:null}], used: {_count:{_all:0},_sum:{estimatedMaxCostIrr:null}}, reason: 'CAMPAIGN_BUDGET' },
  ])('rechecks campaign availability and claim budget %#', async ({current,used,reason}) => {
    const { db, service, send } = harness();
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...row, campaignId: campaign.id, sourceKey: `newsletter-campaign:${campaign.id}` }]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]).mockResolvedValueOnce(current);
    if (used) db.newsletterDelivery.aggregate.mockResolvedValueOnce(used);
    await service.dispatch(now);
    expect(db.newsletterDelivery.update).toHaveBeenCalledWith({ where: { id: row.id }, data: { status: 'SUPPRESSED', completedAt: now, resultReason: reason } });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { patch: {}, eligibleRows: [eligible], welcome: 'code', reason: null },
    { patch: { campaignId: 'campaign' }, eligibleRows: [eligible], welcome: 'code', reason: 'SOURCE_CHANGED' },
    { patch: { expiresAt: new Date(0) }, eligibleRows: [eligible], welcome: 'code', reason: 'EXPIRED_OR_CANCELLED' },
    { patch: {}, eligibleRows: [], welcome: 'code', reason: 'CONSENT_REVOKED' },
    { patch: {}, eligibleRows: [eligible], welcome: null, reason: 'SOURCE_CHANGED' },
  ])('claim resolves welcome SMS only from a current identity and approved offer %#', async ({patch,eligibleRows,welcome,reason}) => {
    const {db,service,send}=harness();
    const delivery={...row,sourceKey:'newsletter-welcome:coupon',expiresAt:new Date(Date.now()+60000),...patch};
    vi.mocked(readNewsletterWelcomeSmsText).mockReset().mockResolvedValue(welcome);
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([delivery]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(eligibleRows);
    await service.dispatch(now);
    if(reason){
      expect(send).not.toHaveBeenCalled();
      expect(db.newsletterDelivery.update).toHaveBeenCalledWith({where:{id:row.id},data:{status:'SUPPRESSED',completedAt:now,resultReason:reason}});
    }else{
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0][1]).toMatch(/^code\n/u);
      expect(db.newsletterDelivery.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.not.objectContaining({content:'code'})}));
    }
  });
  it('does not send a stale lease; stops the pass after a definite provider rejection', async () => {
    const { db, service, send } = harness();
    db.$queryRaw.mockResolvedValueOnce([]);
    for (let i=0;i<2;i++) db.$queryRaw.mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]);
    db.newsletterDelivery.findFirst.mockResolvedValueOnce(null);
    send.mockResolvedValueOnce({status:'FAILED',reason:'REJECTED'});
    await service.dispatch(now);
    expect(send).toHaveBeenCalledOnce();
    expect(db.newsletterDelivery.findFirst).toHaveBeenCalledTimes(2);
    expect(db.newsletterDelivery.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({data: expect.objectContaining({status:'FAILED',resultReason:'REJECTED'})}));
  });

  it('does not create automatic SMS copies with only membership/campaign commissioned', async () => {
    const { db, service, send } = harness();
    vi.mocked(newsletterAutomaticAlertCutoff).mockReturnValue(null);
    await service.queueAlerts(db as never, [{ userId: 'user', sourceKey: row.sourceKey, watchCreatedAt: now, text: 'خبر' }], now);
    expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([row]); // defensive guard on unexpected SQL result
    await service.dispatch(now);
    expect(send).not.toHaveBeenCalled();
    expect(db.newsletterDelivery.update).not.toHaveBeenCalled();
  });
  it('preserves pending intents and audience cursor during quiet hours', async () => {
    const { db, service, send } = harness();
    vi.mocked(newsletterSmsSendWindow).mockReturnValue(false);
    await service.dispatch(now);
    expect(db.inboxCampaign.update).not.toHaveBeenCalled();
    expect(db.newsletterDelivery.update).not.toHaveBeenCalled();
    expect(db.newsletterDelivery.createMany).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('releases only the exact unattempted claim after crossing into quiet hours', async () => {
    const { db, service, send } = harness();
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]);
    send.mockResolvedValueOnce({ status: 'DEFERRED', reason: 'QUIET_HOURS' });
    await service.dispatch(now);
    expect(db.newsletterDelivery.updateMany).toHaveBeenCalledWith({
      where: { id: row.id, status: 'DISPATCHING', claimedAt: now },
      data: { status: 'PENDING', claimedAt: null, estimatedMaxCostIrr: null, unsubscribeTokenHash: null },
    });
    expect(send).toHaveBeenCalledOnce();
    // No further claims in this pass, and the next dispatch must recheck consent.
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([row]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await service.dispatch(now);
    expect(send).toHaveBeenCalledOnce();
    expect(db.newsletterDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'SUPPRESSED', resultReason: 'CONSENT_REVOKED' }),
    }));
  });
  it('does not allow pre-activation or unknown source rows through an active campaign policy', async () => {
    const { db, service, send } = harness();
    vi.mocked(newsletterCampaignCutoff).mockReturnValue(new Date(now.getTime() - 1000));
    const previous = { ...row, campaignId: 'campaign', sourceKey: 'newsletter-campaign:campaign', createdAt: new Date(0) };
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([previous]);
    await service.dispatch(now);
    db.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...row, sourceKey: 'review-invitation:p' }]);
    await service.dispatch(now);
    expect(send).not.toHaveBeenCalled();
    expect(db.newsletterDelivery.update).not.toHaveBeenCalled();
  });
});

describe('review invitation claim uses the dedicated proof', () => {
  beforeEach(() => {
    vi.mocked(newsletterSmsPolicy).mockReturnValue(policy);
    vi.mocked(newsletterCampaignCutoff).mockReturnValue(null);
    vi.mocked(newsletterSmsSendWindow).mockReturnValue(true);
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION', '20261227-v1');
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE', now.toISOString());
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does not claim a review invitation during quiet hours', async () => {
    const { db, service, send } = harness();
    vi.mocked(newsletterSmsSendWindow).mockReturnValueOnce(true).mockReturnValue(false);
    await service.dispatch(now);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([null, 'ثبت نظر:\nhttps://iraniyaragh.com/products/hinge#reviews'])('sends only a currently approved link %#', async text => {
    const { db, service, send } = harness();
    const invite = { ...row, sourceKey: 'review-invitation:p' };
    vi.mocked(readReviewInvitationSmsText).mockResolvedValueOnce(text);
    db.$queryRaw.mockResolvedValueOnce([invite]).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([eligible]);
    await service.dispatch(now);
    expect(readReviewInvitationSmsText).toHaveBeenCalledWith(db, invite, expect.any(Date));
    if (text) {
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]![1]).toContain(text);
    } else {
      expect(send).not.toHaveBeenCalled();
      expect(db.newsletterDelivery.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SUPPRESSED', resultReason: 'SOURCE_CHANGED' }) }));
    }
  });
});
