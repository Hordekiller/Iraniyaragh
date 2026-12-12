import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { OutboxConsumerService } from '../outbox/outbox-consumer.service';
import { AdminPaymentRefundService } from '../payments/admin-payment-refund.service';
import { LoyaltyService } from './loyalty.service';

describe.sequential('loyalty for verified purchases in an isolated database', () => {
  const db = new PrismaService();
  const audit = { record: async () => undefined } as never;
  const loyalty = new LoyaltyService(db, new CatalogIdempotencyService(db), audit);
  const refunds = new AdminPaymentRefundService(db, audit);
  const outbox = new OutboxConsumerService(db);
  const suffix = randomUUID().slice(0, 8);
  const actors = ['inviter', 'referred', 'other'].map(role => `loyalty-${role}-${suffix}`);
  const [inviter, referred, other] = actors;
  const ids = actors.map(id => `customer-${id}`);
  const paymentIds: string[] = [];
  const orderIds: string[] = [];
  let addedPolicy: number | null = null;
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await db.$connect();
    connected = true;
    for (const [index, id] of actors.entries()) {
      const digits = (BigInt(`0x${suffix}`) % 100_000_000n).toString().padStart(8, '0');
      const mobile = `+989${index}${digits}`;
      await db.user.create({ data: { id, mobile, status: 'ACTIVE', isMobileVerified: true, mobileVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
      await db.customer.create({ data: { id: ids[index], userId: id, mobile } });
    }
  });

  afterAll(async () => {
    if (!connected) return;
    const events = (await db.outboxEvent.findMany({ where: { aggregateId: { in: paymentIds } }, select: { id: true } })).map(row => row.id);
    await db.loyaltyEntry.deleteMany({ where: { customerId: { in: ids } } });
    await db.loyaltyPurchase.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await db.loyaltyReferral.deleteMany({ where: { customerId: { in: ids } } });
    await db.loyaltyInvite.deleteMany({ where: { customerId: { in: ids } } });
    if (addedPolicy) await db.loyaltyPolicy.delete({ where: { version: addedPolicy } });
    await db.inAppNotification.deleteMany({ where: { OR: events.map(id => ({ dedupKey: { startsWith: `${id}:` } })) } });
    await db.outboxEffect.deleteMany({ where: { eventId: { in: events } } });
    await db.outboxEvent.deleteMany({ where: { id: { in: events } } });
    await db.$transaction(async tx => {
      await tx.payment.updateMany({ where: { id: { in: paymentIds } }, data: { refundedAmount: 0n } });
      await tx.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentTransition.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.payment.deleteMany({ where: { id: { in: paymentIds } } });
    });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: { in: actors } } });
    await db.customer.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: actors } } });
    await db.$disconnect();
  });

  async function payment(label: string, gatewayEnvironment: 'live' | 'sandbox', verified = true) {
    const order = await db.order.create({ data: {
      number: `LOYALTY-${suffix}-${label}`, customerId: ids[1], status: 'PAID', subtotal: 2_500n, grandTotal: 2_500n,
      addressSnapshot: { test: true }, shippingMethod: 'STANDARD', shippingMethodTitle: 'Fixture shipping',
      shippingPolicyRevision: 'test', pricePolicyRevision: 'test', reservationExpiresAt: new Date(Date.now() + 60_000),
    } });
    orderIds.push(order.id);
    const pay = await db.payment.create({ data: {
      orderId: order.id, provider: 'zarinpal', amount: 2_500n, status: 'PAID', gatewayEnvironment,
      referenceId: `fixture-ref-${suffix}-${label}`, authority: `fixture-auth-${suffix}-${label}`,
      idempotencyKey: `fixture-pay-${suffix}-${label}`, idempotencyFingerprint: 'f'.repeat(64),
    } });
    paymentIds.push(pay.id);
    return db.outboxEvent.create({ data: {
      topic: 'PAYMENT_VERIFIED', aggregateType: 'payment', aggregateId: pay.id, payload: { test: true },
      deduplicationKey: verified ? `payment-verified:${pay.id}` : `fixture-unverified:${pay.id}`,
    } });
  }

  async function refund(paymentId: string, amountMinorUnits: string, label: string) {
    await refunds.record({ paymentId, actorId: inviter, requestId: `req-${suffix}-${label}`,
      idempotencyKey: `loyalty-refund-${label}`, amountMinorUnits,
      gatewayReferenceId: `fixture-gateway-${suffix}-${label}`, reason: 'LOYALTY_FIXTURE' });
    return (await db.outboxEvent.findFirstOrThrow({ where: { aggregateId: paymentId, topic: 'PAYMENT_REFUNDED', consumedAt: null } })).id;
  }

  it('uses explicit rules and cancels both awards after gateway evidence reduces eligibility', async () => {
    const before = await loyalty.policy();
    expect(before).toMatchObject({ purchaseUnitIrr: null, referralBonus: null });
    await expect(loyalty.makeInvite(inviter, 'loyalty-before')).rejects.toMatchObject({ status: 409 });
    const rules = { expectedVersion: before.version, purchaseUnitIrr: '1000', referralBonus: 4, referralFloorIrr: '2000' };
    const current = await loyalty.updatePolicy(inviter, 'loyalty-rule-key', rules);
    addedPolicy = current.version;
    await expect(loyalty.updatePolicy(inviter, 'loyalty-rule-key', rules)).resolves.toEqual(current);
    await expect(loyalty.updatePolicy(inviter, 'loyalty-stale-key', rules)).rejects.toMatchObject({ status: 409 });
    const { code } = await loyalty.makeInvite(inviter, 'loyalty-invite-key');
    await expect(loyalty.attachInvite(inviter, 'loyalty-self-key', code)).rejects.toMatchObject({ status: 404 });
    await expect(loyalty.attachInvite(referred, 'loyalty-attach-key', code)).resolves.toEqual({ registered: true });

    for (const fixture of [await payment('sandbox', 'sandbox'), await payment('missing-proof', 'live', false)]) {
      await outbox.consume(fixture.id);
    }
    expect((await loyalty.account(referred)).balance).toBe('0');
    const verified = await payment('verified', 'live');
    await Promise.all([outbox.consume(verified.id), outbox.consume(verified.id)]);
    expect((await loyalty.account(referred)).balance).toBe('2');
    expect((await loyalty.account(inviter)).balance).toBe('4');
    await expect(loyalty.account(other)).resolves.toMatchObject({ balance: '0', inviteCode: null, referralRegistered: false });

    const partial = await refund(verified.aggregateId, '1000', 'partial');
    await outbox.consume(partial);
    expect((await loyalty.account(referred)).balance).toBe('1');
    expect((await loyalty.account(inviter)).balance).toBe('0');
    const full = await refund(verified.aggregateId, '1500', 'full');
    await outbox.consume(full);
    await outbox.consume(full);
    const final = await loyalty.account(referred);
    expect(final.balance).toBe('0');
    expect(final.recent.map(entry => entry.points)).toEqual(['-1', '-1', '2']);
  });
});
