import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { ReviewsService } from '../reviews/reviews.service';
import { NewsletterService } from './newsletter.service';
import { NewsletterDeliveryService } from './newsletter-delivery.service';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { NewsletterUnsubscribeService } from './newsletter-unsubscribe.service';
import { NEWSLETTER_CONSENT_VERSION } from './newsletter-policy';
import { REVIEW_INVITATION_CONSENT_VERSION } from './review-invitation-policy';
import { queueReviewInvitation } from './review-invitation';

vi.mock('./newsletter-policy', async original => ({
  ...await original<typeof import('./newsletter-policy')>(),
  newsletterSmsPolicy: () => ({ apiKey: 'fixture-only', lineNumber: 12345, timeoutMs: 500,
    maxRecipients: 10, dailyMaxSends: 10, minIntervalHours: 24, maxCostPerSendIrr: 1000 }),
}));

const dispatch = vi.hoisted(() => ({ windowOpen: true }));
vi.mock('./newsletter-sms-guard', async original => ({
  ...await original<typeof import('./newsletter-sms-guard')>(),
  newsletterSmsSendWindow: () => dispatch.windowOpen,
}));

describe.sequential('review invitation on isolated PostgreSQL', () => {
  const db = new PrismaService();
  const audit = { record: vi.fn(async () => undefined) } as never;
  const service = new NewsletterService(db, new CatalogIdempotencyService(db), audit);
  const delivery = new NewsletterDeliveryService(db);
  const unsubscribe = new NewsletterUnsubscribeService(db, audit);
  const suffix = randomUUID().replaceAll('-', '').slice(0, 8);
  const key = () => 'fixture-' + randomUUID();
  const userIds: string[] = [];
  const customerIds: string[] = [];
  const productIds: string[] = [];
  const orderIds: string[] = [];

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await db.$connect();
  });
  beforeEach(() => {
    dispatch.windowOpen = true;
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_ENABLED', 'true');
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION', REVIEW_INVITATION_CONSENT_VERSION);
    vi.stubEnv('NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE', new Date(Date.now() - 120_000).toISOString());
    vi.stubEnv('NEWSLETTER_SMS_REPORT_ENABLED', 'false');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  afterAll(async () => {
    await db.newsletterDelivery.deleteMany({ where: { userId: { in: userIds } } });
    await db.reviewInvitationConsent.deleteMany({ where: { userId: { in: userIds } } });
    await db.productReviewCommand.deleteMany({ where: { actorId: { in: userIds } } });
    await db.productReview.deleteMany({ where: { productId: { in: productIds } } });
    await db.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.fulfillmentTransition.deleteMany({ where: { fulfillment: { orderId: { in: orderIds } } } });
    await db.fulfillment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.$transaction(async tx => {
      await tx.payment.updateMany({ where: { orderId: { in: orderIds } }, data: { refundedAmount: 0n } });
      await tx.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
      await tx.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: { in: userIds } } });
    await db.customer.deleteMany({ where: { id: { in: customerIds } } });
    await db.productVariant.deleteMany({ where: { productId: { in: productIds } } });
    await db.product.deleteMany({ where: { id: { in: productIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  async function member() {
    const index = userIds.length;
    const mobile = '+989' + index.toString() + (BigInt('0x' + suffix) % 100_000_000n).toString().padStart(8, '0');
    const user = await db.user.create({ data: { mobile, status: 'ACTIVE', isMobileVerified: true, mobileVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
    userIds.push(user.id);
    const customer = await db.customer.create({ data: { userId: user.id, mobile } });
    customerIds.push(customer.id);
    await service.update(user.id, { channel: 'SMS', enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION, expectedGeneration: 0 }, key());
    return { userId: user.id, customerId: customer.id };
  }
  async function grant(userId: string) {
    const pref = await service.reviewInvitationPreference(userId);
    return service.updateReviewInvitation(userId, { enabled: true, consentVersion: REVIEW_INVITATION_CONSENT_VERSION,
      expectedGeneration: pref.generation, expectedNewsletterGeneration: pref.newsletterGeneration }, key());
  }
  async function createProduct() {
    const slug = 'review-' + suffix + '-' + productIds.length;
    const product = await db.product.create({ data: { name: 'Fixture', slug, status: 'ACTIVE' } });
    productIds.push(product.id);
    const variant = await db.productVariant.create({ data: { productId: product.id, sku: slug, skuKey: slug,
      salePrice: 1000n, combinationSignature: 'fixture-' + slug } });
    return { id: product.id, slug, variantId: variant.id };
  }
  async function order(customerId: string, variantId: string, proof = true, eventDate?: Date) {
    const date = eventDate ?? new Date(Date.now() + 5);
    const index = orderIds.length;
    const row = await db.order.create({ data: { number: 'REVIEW-' + suffix + '-' + index, customerId, status: 'PAID',
      subtotal: 1000n, grandTotal: 1000n, addressSnapshot: {}, shippingMethod: 'post', shippingMethodTitle: 'Fixture',
      shippingPolicyRevision: 'r', pricePolicyRevision: 'r', reservationExpiresAt: new Date(),
      items: { create: [{ variantId, sku: 'fixture', title: 'fixture', productTitle: 'fixture', ordinal: 1, quantity: 1, unitPrice: 1000n, total: 1000n }] },
      payments: { create: { provider: 'fixture', amount: 1000n, status: 'PAID', gatewayEnvironment: 'live', referenceId: 'fixture-' + suffix + '-' + index, idempotencyKey: key(), idempotencyFingerprint: 'a'.repeat(64) } },
      fulfillment: { create: { status: 'DELIVERED' } },
    } });
    orderIds.push(row.id);
    const fulfillment = await db.fulfillment.findUniqueOrThrow({ where: { orderId: row.id } });
    await db.shipment.create({ data: { orderId: row.id, fulfillmentId: fulfillment.id, carrier: 'post', addressSnapshot: {},
      trackingCode: 'fixture-' + suffix + '-' + index, requestId: key() } });
    await db.fulfillmentTransition.create({ data: { fulfillmentId: fulfillment.id, from: 'SHIPPED', to: 'DELIVERED',
      reason: proof ? 'STAFF_DELIVERY_PROOF:fixture-proof' : 'unproven', actorId: userIds[0], createdAt: date, requestId: key() } });
    // Ensure claimed wall time is after delivery, not a synthetic future event.
    await new Promise(resolve => setTimeout(resolve, Math.max(0, date.getTime() - Date.now() + 1)));
    return { id: row.id, date };
  }
  async function enqueue(entry: { id: string; date: Date }) {
    return db.$transaction(tx => queueReviewInvitation(tx, entry.id, entry.date));
  }
  const messages = (userId: string) => db.newsletterDelivery.findMany({ where: { userId, sourceKey: { startsWith: 'review-invitation:' } } });

  it('never infers permission from generic membership, and rejects pre-consent or unproven delivery', async () => {
    const { userId, customerId } = await member();
    const item = await createProduct();
    const earlier = await order(customerId, item.variantId);
    await enqueue(earlier);
    expect(await messages(userId)).toHaveLength(0);
    let consent = await service.reviewInvitationPreference(userId);
    expect(consent).toMatchObject({ available: true, enabled: false, generation: 0 });
    expect(await grant(userId)).toMatchObject({ enabled: true, generation: 1 });
    await enqueue(earlier);
    const noProof = await order(customerId, item.variantId, false);
    await enqueue(noProof);
    const sandbox = await order(customerId, item.variantId);
    await db.payment.updateMany({ where: { orderId: sandbox.id }, data: { gatewayEnvironment: 'sandbox' } });
    await enqueue(sandbox);
    expect(await messages(userId)).toHaveLength(0);
    consent = await service.reviewInvitationPreference(userId);
    await expect(service.updateReviewInvitation(userId, { enabled: true, consentVersion: REVIEW_INVITATION_CONSENT_VERSION,
      expectedGeneration: 0, expectedNewsletterGeneration: consent.newsletterGeneration }, key())).rejects.toMatchObject({ status: 409 });
  });

  it('deduplicates concurrent event replay and repeat product purchases; dispatches only public review URL and honors global unsubscribe', async () => {
    const { userId, customerId } = await member();
    const item = await createProduct();
    await grant(userId);
    const delivered = await order(customerId, item.variantId);
    await Promise.all([enqueue(delivered), enqueue(delivered)]);
    await enqueue(await order(customerId, item.variantId));
    expect(await messages(userId)).toHaveLength(1);
    const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send').mockResolvedValue({
      status: 'SUBMITTED', providerMessageId: '12345', providerPackId: '00000000-0000-4000-8000-000000000001',
    });
    dispatch.windowOpen = false;
    await delivery.dispatch(new Date());
    expect(send).not.toHaveBeenCalled();
    expect((await messages(userId))[0]).toMatchObject({ status: 'PENDING', claimedAt: null });
    dispatch.windowOpen = true;
    await delivery.dispatch(new Date());
    await delivery.dispatch(new Date());
    expect(send).toHaveBeenCalledOnce();
    const sms = send.mock.calls[0]![1];
    expect(sms).toContain('/products/' + item.slug + '#reviews');
    expect(sms).not.toContain(delivered.id);
    expect(sms).not.toContain(userId);
    const token = sms.split('#').at(-1)!;
    expect(token).toHaveLength(43);
    await unsubscribe.revoke(token);
    expect(await service.reviewInvitationPreference(userId)).toMatchObject({ enabled: false });
    const me = await service.me(userId);
    expect(me.channels.sms.enabled).toBe(false);
    await service.update(userId, { channel: 'SMS', enabled: true, consentVersion: NEWSLETTER_CONSENT_VERSION,
      expectedGeneration: me.channels.sms.generation }, key());
    expect(await service.reviewInvitationPreference(userId)).toMatchObject({ enabled: false });
  });

  it('suppresses queued intent after independent withdrawal, product review, or refund before claim', async () => {
    for (const mode of ['withdraw', 'review', 'refund'] as const) {
      const { userId, customerId } = await member();
      const item = await createProduct();
      const granted = await grant(userId);
      const delivered = await order(customerId, item.variantId);
      await enqueue(delivered);
      expect(await messages(userId)).toHaveLength(1);
      if (mode === 'withdraw') {
        await service.updateReviewInvitation(userId, { enabled: false, consentVersion: REVIEW_INVITATION_CONSENT_VERSION }, key());
        await expect(service.updateReviewInvitation(userId, { enabled: true, consentVersion: REVIEW_INVITATION_CONSENT_VERSION,
          expectedGeneration: granted.generation, expectedNewsletterGeneration: granted.newsletterGeneration }, key())).rejects.toMatchObject({ status: 409 });
        expect((await service.me(userId)).channels.sms.enabled).toBe(true);
      } else if (mode === 'review') {
        await new ReviewsService(db, audit).create(userId, key(), item.slug, { rating: 5, title: null, body: 'Synthetic test review' }, key());
      } else {
        await db.$transaction(async tx => {
          const payment = await tx.payment.findFirstOrThrow({ where: { orderId: delivered.id } });
          await tx.refund.create({ data: { paymentId: payment.id, amount: 100n, gatewayReferenceId: key(), reason: 'Fixture refund',
            idempotencyKey: randomUUID().replaceAll('-', '').repeat(2), idempotencyFingerprint: 'b'.repeat(64),
            actorId: userId, requestId: key() } });
          await tx.payment.update({ where: { id: payment.id }, data: { status: 'PARTIALLY_REFUNDED', refundedAmount: 100n } });
        });
      }
      const send = vi.spyOn(NewsletterSmsProvider.prototype, 'send').mockResolvedValue({ status: 'UNKNOWN', reason: 'PROVIDER_RESULT_UNKNOWN' });
      await delivery.dispatch(new Date());
      expect(send).not.toHaveBeenCalled();
      expect((await messages(userId))[0]).toMatchObject({ status: 'SUPPRESSED', resultReason: 'SOURCE_CHANGED' });
      send.mockRestore();
    }
  });
});
