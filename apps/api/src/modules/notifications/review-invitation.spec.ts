import { afterEach, describe, expect, it, vi } from 'vitest';
import { queueReviewInvitation, readReviewInvitationSmsText } from './review-invitation';
import {
  REVIEW_INVITATION_CONSENT_VERSION, REVIEW_INVITATION_LIFETIME_MS,
  reviewInvitationCutoff, reviewInvitationReadiness, reviewInvitationSourceKey, reviewInvitationText,
} from './review-invitation-policy';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';
import { composeNewsletterSms } from './newsletter-delivery.service';

const now = new Date('2026-12-27T20:30:00.000Z');
const activeEnv = {
  NODE_ENV: 'production', NEWSLETTER_SMS_ENABLED: 'true', NEWSLETTER_SMS_APPROVED_POLICY_VERSION: NEWSLETTER_CONSENT_VERSION,
  NEWSLETTER_SMS_API_KEY: 'isolated-test-only', NEWSLETTER_SMS_LINE_NUMBER: '3000000',
  NEWSLETTER_SMS_MAX_RECIPIENTS: '10', NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR: '1000', NEWSLETTER_SMS_DAILY_MAX_SENDS: '10',
  NEWSLETTER_SMS_MIN_INTERVAL_HOURS: '24', NEWSLETTER_REVIEW_INVITATIONS_ENABLED: 'true',
  NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION: REVIEW_INVITATION_CONSENT_VERSION,
  NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE: '2026-12-27T19:00:00.000Z',
};
const eventDate = new Date('2026-12-27T20:00:00.000Z');
const consent = { newsletterGeneration: 3, reviewGeneration: 4, optedInAt: new Date('2026-12-27T19:30:00.000Z') };
const product = (id = 'p1', slug = 'hinge-small') => ({ variant: { product: { id, slug } } });
const row = { userId: 'u', sourceKey: 'review-invitation:p1', campaignId: null, consentGeneration: 3,
  reviewConsentGeneration: 4, reviewOrderId: 'order-1', expiresAt: new Date(now.getTime() + 1000) };
function ready() { for (const [key, value] of Object.entries(activeEnv)) vi.stubEnv(key, value); }
function db() {
  return {
    order: { findUnique: vi.fn().mockResolvedValue({ customer: { userId: 'u' } }) },
    orderItem: { findMany: vi.fn().mockResolvedValue([product()]) },
    newsletterDelivery: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([consent]), $executeRaw: vi.fn(),
  };
}
afterEach(() => vi.unstubAllEnvs());

describe('review invitation policy', () => {
  it('requires independent approval and an exact nonfuture start time', () => {
    expect(reviewInvitationReadiness({}, now).blockingReason).toBe('DISABLED');
    expect(reviewInvitationReadiness({ ...activeEnv, NEWSLETTER_SMS_ENABLED: 'false' }, now).blockingReason).toBe('SMS_NOT_READY');
    expect(reviewInvitationReadiness({ ...activeEnv, NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION: '' }, now).blockingReason).toBe('POLICY_NOT_APPROVED');
    for (const invalid of ['', '2026-02-30T00:00:00.000Z', '2026-12-27T21:00:00.000Z', '2026-12-27T19:00:00Z']) {
      expect(reviewInvitationReadiness({ ...activeEnv, NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE: invalid }, now).blockingReason).toBe('INVALID_CUTOFF');
    }
    expect(reviewInvitationReadiness(activeEnv, now)).toEqual({ ready: true, blockingReason: null });
    expect(reviewInvitationCutoff(activeEnv)?.toISOString()).toBe(activeEnv.NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE);
  });

  it('uses only a direct safe public product review URL and never truncates an oversized message', () => {
    expect(reviewInvitationText('hinge-small')).toBe('ثبت نظر:\nhttps://iraniyaragh.com/products/hinge-small#reviews');
    const token = 'A'.repeat(43);
    expect(composeNewsletterSms(reviewInvitationText('hinge-small')!, token)).toContain('#reviews');
    for (const slug of ['../account', 'https://evil.test', 'x?token=abc', 'x#abc', 'x--y', 'در', 'x'.repeat(80)]) {
      expect(reviewInvitationText(slug)).toBeNull();
    }
    expect(reviewInvitationSourceKey('p-1_a')).toBe('review-invitation:p-1_a');
    expect(reviewInvitationSourceKey('p:1')).toBeNull();
  });
});

describe('review invitation outbox/claim guard', () => {
  it('performs no writes while off, for invalid/old/future events or without an explicit consent', async () => {
    const tx = db();
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_ENABLED', 'false');
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    expect(tx.order.findUnique).not.toHaveBeenCalled();
    ready();
    for (const when of [new Date(0), new Date(now.getTime() + 1), null as never]) {
      await queueReviewInvitation(tx as never, 'order-1', when, now);
    }
    tx.order.findUnique.mockResolvedValueOnce({ customer: { userId: null } });
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    tx.$queryRaw.mockResolvedValueOnce([]);
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    tx.$queryRaw.mockResolvedValueOnce([{ ...consent, optedInAt: eventDate }]);
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    expect(tx.newsletterDelivery.createMany).not.toHaveBeenCalled();
  });

  it('picks one eligible ordered product, includes only public canonical link, and never repeats an order or product', async () => {
    ready();
    const tx = db();
    tx.newsletterDelivery.findFirst.mockResolvedValueOnce({ id: 'duplicate' });
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    tx.orderItem.findMany.mockResolvedValueOnce([product('p1', 'invalid/path')]);
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    tx.orderItem.findMany.mockResolvedValueOnce([product(), product('p2', 'drawer-slide')]);
    tx.newsletterDelivery.findMany.mockResolvedValueOnce([{ sourceKey: 'review-invitation:p1' }]);
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    expect(tx.newsletterDelivery.createMany).toHaveBeenCalledOnce();
    expect(tx.newsletterDelivery.createMany).toHaveBeenCalledWith({ skipDuplicates: true, data: {
      userId: 'u', channel: 'SMS', sourceKey: 'review-invitation:p2', content: 'ثبت نظر:\nhttps://iraniyaragh.com/products/drawer-slide#reviews',
      consentGeneration: 3, reviewConsentGeneration: 4, reviewOrderId: 'order-1',
      expiresAt: new Date(eventDate.getTime() + REVIEW_INVITATION_LIFETIME_MS),
    } });
    expect(tx.orderItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      order: expect.objectContaining({ id: 'order-1', status: 'PAID', returns: { none: {} } }),
    }) }));
    tx.newsletterDelivery.findMany.mockResolvedValueOnce([{ sourceKey: 'review-invitation:p1' }]);
    await queueReviewInvitation(tx as never, 'order-1', eventDate, now);
    expect(tx.newsletterDelivery.createMany).toHaveBeenCalledOnce();
  });

  it('rejects missing metadata, stale generation, expired/readiness and changed eligibility at claim', async () => {
    ready(); const tx = db();
    for (const invalid of [{ ...row, campaignId: 'c' }, { ...row, reviewOrderId: null }, { ...row, reviewConsentGeneration: null },
      { ...row, expiresAt: now }, { ...row, sourceKey: 'foreign:p1' }, { ...row, sourceKey: 'review-invitation:' }]) {
      expect(await readReviewInvitationSmsText(tx as never, invalid as never, now)).toBeNull();
    }
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...consent, reviewGeneration: 5 }]);
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toBeNull();
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...consent, newsletterGeneration: 5 }]);
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toBeNull();
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toBeNull();
    tx.orderItem.findMany.mockResolvedValueOnce([]);
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toBeNull();
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_ENABLED', 'false');
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toBeNull();
  });

  it('rebuilds the current purchased product canonical URL under the order lock', async () => {
    ready();
    const tx = db();
    tx.orderItem.findMany.mockResolvedValueOnce([product('p1', 'new-slug')]);
    expect(await readReviewInvitationSmsText(tx as never, row as never, now)).toContain('/products/new-slug#reviews');
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.orderItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      variant: { product: expect.objectContaining({ id: 'p1', status: 'ACTIVE', reviews: { none: { customer: { userId: 'u' } } } }) },
    }) }));
  });
});
