import { AuditLogService } from '../audit/audit-log.service';
import { AdminPaymentRefundService } from '../payments/admin-payment-refund.service';
import { PaymentVerificationService } from '../payments/payment-verification.service';
import { OrderCommandService } from '../orders/order-command.service';
import { LoyaltyService } from './loyalty.service';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { reserveLoyaltyForOrderIn, settleLoyaltyForOrderIn } from './loyalty-redemption-persistence';

const enabled = process.env.LOYALTY_RESERVATION_DB_REHEARSAL === 'true';

describe.skipIf(!enabled)('loyalty reservation persistence on disposable PostgreSQL', () => {
  const databaseUrl = process.env.LOYALTY_REHEARSAL_URL ?? process.env.DATABASE_URL;
  const db = new PrismaService({ datasourceUrl: databaseUrl });
  const account = new LoyaltyService(db, {} as never, {} as never);
  const id = randomUUID().slice(0, 8);
  const env = {
    LOYALTY_REDEMPTION_ENABLED: 'true',
    LOYALTY_REDEMPTION_POLICY_REVISION: `fixture-${id}`,
    LOYALTY_REDEMPTION_APPROVED_REVISION: `fixture-${id}`,
    LOYALTY_REDEMPTION_IRR_PER_POINT: '100',
    LOYALTY_REDEMPTION_MINIMUM_POINTS: '2',
    LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: '1000',
    LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '2000',
    LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256: createHash('sha256').update(JSON.stringify([
      'loyalty-redemption-v1', `fixture-${id}`, '100', '2', '1000', '2000',
    ])).digest('hex'),
  };
  let connected = false;

  beforeAll(async () => {
    const checked = assertIsolatedTestDatabase({ databaseUrl, nodeEnvironment: process.env.NODE_ENV });
    const parsed = new URL(checked.databaseUrl);
    if (checked.databaseName !== 'loyalty_test' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
      throw new Error('Loyalty rehearsal requires a dedicated localhost loyalty_test database.');
    }
    await db.$connect();
    connected = true;
  });
  // The hold and policy tables are intentionally immutable. Never delete
  // financial rows for test cleanup; discard this dedicated DB after testing.
  afterAll(async () => { if (connected) await db.$disconnect(); });

  async function customer(label: string, points = 15n) {
    const actor = `fixture-${id}-${label}`;
    const digits = (BigInt(`0x${randomUUID().replace(/-/g,'').slice(0,12)}`) % 1_000_000_000n).toString().padStart(9,'0');
    const mobile = `+989${digits}`;
    await db.user.create({ data: { id: actor, mobile, status: 'ACTIVE', isMobileVerified: true, mobileVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60_000) } });
    const row = await db.customer.create({ data: { id: actor, userId: actor, mobile } });
    const sourceOrder = await order(row.id, 'source-' + label, 'PAID');
    const sourcePayment = await payment(sourceOrder.id, 'source-' + label);
    const event = await verified(sourcePayment.id, true);
    await db.loyaltyEntry.create({ data: { customerId: row.id, eventId: event.id, kind: 'PURCHASE', points } });
    return { customerId: row.id, sourcePaymentId: sourcePayment.id };
  }
  async function order(customerId: string, label: string, status: 'PENDING_PAYMENT' | 'PAID' = 'PENDING_PAYMENT') {
    return db.order.create({ data: {
      number: `LOYALTY-${id}-${label}`, customerId, status, subtotal: 5000n, discount: 1000n,
      shipping: 500n, grandTotal: 4500n, addressSnapshot: { fixture: true }, shippingMethod: 'STANDARD',
      shippingMethodTitle: 'Fixture shipping', shippingPolicyRevision: 'fixture', pricePolicyRevision: 'fixture',
      reservationExpiresAt: new Date(Date.now() + 60000),
    } });
  }
  async function payment(orderId: string, label: string) {
    return db.payment.create({ data: {
      orderId, provider: 'zarinpal', amount: 4500n, status: 'PAID', gatewayEnvironment: 'live',
      referenceId: `fixture-ref-${id}-${label}`, authority: `fixture-auth-${id}-${label}`,
      idempotencyKey: `fixture-pay-${id}-${label}`, idempotencyFingerprint: 'a'.repeat(64),
    } });
  }
  async function verified(paymentId: string, consumed: boolean, cancelled = false) {
    const topic = cancelled ? 'PAYMENT_VERIFIED_AFTER_CANCELLED' : 'PAYMENT_VERIFIED';
    const prefix = cancelled ? 'payment-verified-after-cancelled:' : 'payment-verified:';
    return db.outboxEvent.create({ data: {
      topic, aggregateType: 'payment', aggregateId: paymentId, payload: { fixture: true },
      deduplicationKey: prefix + paymentId, ...(consumed ? { consumedAt: new Date() } : {}),
    } });
  }
  function input(orderId: string, customerId: string) {
    return { orderId, customerId, checkoutFingerprint: 'a'.repeat(64), quotedTermsDigest: env.LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256,
      quotedDiscountIrr: 1000n, requestedPoints: 10n, eligibleGoodsIrr: 5000n, payableBeforeLoyaltyIrr: 5500n };
  }
  const serial = { isolationLevel: 'Serializable' as const };
  const reserve = (orderId: string, customerId: string) =>
    db.$transaction(tx => reserveLoyaltyForOrderIn(tx, input(orderId, customerId), env), serial);
  const settle = (command: Parameters<typeof settleLoyaltyForOrderIn>[1]) =>
    db.$transaction(tx => settleLoyaltyForOrderIn(tx, command), serial);

  it('reserves once across concurrent orders and rejects disabled configuration', async () => {
    const c = await customer('race');
    const [a,b] = await Promise.all([order(c.customerId,'race-a'), order(c.customerId,'race-b')]);
    expect(await db.$transaction(tx => reserveLoyaltyForOrderIn(tx, input(a.id,c.customerId), {}), serial)).toBeNull();
    const results = await Promise.allSettled([reserve(a.id,c.customerId), reserve(b.id,c.customerId)]);
    const success = results.filter(r => r.status === 'fulfilled' && r.value !== null);
    expect(success).toHaveLength(1);
    for (const rejection of results.filter(r => r.status === 'rejected')) {
      expect(String(rejection.reason)).toMatch(/serializ|P2034|40001|insufficient/i);
    }
    const rows = await db.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total FROM "LoyaltyRedemptionReservation" WHERE "customerId" = ${c.customerId}`;
    expect(rows[0].total).toBe(1n);
  });

  it('preserves exact replay, refuses forged/changed terms and consumes only verified settlement', async () => {
    const c = await customer('consume');
    const target = await order(c.customerId,'consume');
    const first = await reserve(target.id,c.customerId);
    expect(first).toMatchObject({ state: 'RESERVED', points: 10n, paymentIrr: 4500n });
    expect((await account.account(c.customerId)).balance).toBe("5");
    expect(await reserve(target.id,c.customerId)).toEqual(first);
    const newEnv = { ...env, LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '2001',
      LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256: createHash('sha256').update(JSON.stringify([
        'loyalty-redemption-v1', `fixture-${id}`, '100', '2', '1000', '2001',
      ])).digest('hex') };
    expect(await db.$transaction(tx => reserveLoyaltyForOrderIn(tx,input(target.id,c.customerId),newEnv),serial)).toBeNull();
    const p = await payment(target.id,'consume');
    await db.order.update({ where: { id: target.id }, data: { status: 'PAID' } });
    expect(await settle({ orderId: target.id, customerId: c.customerId, kind: 'VERIFIED_PAYMENT', paymentId: p.id })).toBeNull();
    await expect(db.$executeRaw`UPDATE "LoyaltyRedemptionReservation" SET state = 'CONSUMED',
      "paymentId" = ${p.id}, "terminalAt" = CURRENT_TIMESTAMP WHERE "orderId" = ${target.id}`).rejects.toThrow();
    await verified(p.id,false);
    const command = { orderId: target.id, customerId: c.customerId, kind: 'VERIFIED_PAYMENT' as const, paymentId: p.id };
    const consumed = await settle(command);
    expect(consumed).toMatchObject({ effect: 'CONSUME', heldDelta: -10n, ledgerDelta: -10n });
    expect((await account.account(c.customerId)).balance).toBe("5");
    expect(await settle(command)).toMatchObject({ effect: 'NOOP', heldDelta: 0n, ledgerDelta: 0n });
    await expect(db.$executeRaw`DELETE FROM "LoyaltyRedemptionReservation" WHERE "orderId" = ${target.id}`).rejects.toThrow();
  });

  it('releases only on a real cancellation transition and reconciles late verified payment without a debit', async () => {
    const c = await customer('release');
    const target = await order(c.customerId,'release');
    expect(await reserve(target.id,c.customerId)).not.toBeNull();
    const cmd = { orderId: target.id, customerId: c.customerId, kind: 'RELEASE' as const, reason: 'CANCELLED' as const };
    expect(await settle(cmd)).toBeNull();
    await db.order.update({ where: { id: target.id }, data: { status: 'CANCELLED' } });
    expect(await settle(cmd)).toBeNull();
    await db.orderTransition.create({ data: { orderId: target.id, from: 'PENDING_PAYMENT', to: 'CANCELLED', reason: 'CUSTOMER_CANCELLED' } });
    expect(await settle(cmd)).toMatchObject({ effect: 'RELEASE', heldDelta: -10n, ledgerDelta: 0n });
    expect((await account.account(c.customerId)).balance).toBe('15');
    expect(await settle(cmd)).toMatchObject({ effect: 'NOOP', heldDelta: 0n, ledgerDelta: 0n });
    const p = await payment(target.id,'release');
    await verified(p.id,false,true);
    expect(await settle({ orderId: target.id, customerId: c.customerId, kind: 'VERIFIED_PAYMENT', paymentId: p.id }))
      .toMatchObject({ effect: 'RECONCILE_LATE_PAYMENT', heldDelta: 0n, ledgerDelta: 0n });
    const next = await order(c.customerId,'after-release');
    expect(await reserve(next.id,c.customerId)).toMatchObject({ state: 'RESERVED' });
    await db.order.update({ where: { id: next.id }, data: { status: 'CANCELLED' } });
    await db.orderTransition.create({ data: { orderId: next.id, from: 'PENDING_PAYMENT', to: 'CANCELLED', reason: 'RESERVATION_EXPIRED' } });
    expect(await settle({ ...cmd, orderId: next.id })).toBeNull();
    expect(await settle({ ...cmd, orderId: next.id, reason: 'EXPIRED' })).toMatchObject({ effect: 'RELEASE', ledgerDelta: 0n });
  });

  it('blocks pending referred-customer refund evidence for the inviter and rejects foreign order ownership', async () => {
    const inviter = await customer('inviter');
    const referred = await customer('referred');
    const target = await order(inviter.customerId, 'inviter-target');
    expect(await reserve(target.id,referred.customerId)).toBeNull();
    const p = await db.loyaltyPolicy.create({ data: {
      version: Number(BigInt('0x' + id) % 2_000_000_000n) + 1, referralBonus: 4, referralFloorIrr: 1000n,
    } });
    await db.loyaltyInvite.create({ data: { customerId: inviter.customerId, code: randomUUID().replace(/-/g,'') } });
    await db.loyaltyReferral.create({ data: {
      customerId: referred.customerId, inviterId: inviter.customerId, policyVersion: p.version,
      attributedAt: new Date(Date.now() - 60_000),
    } });
    await db.outboxEvent.create({ data: {
      topic: 'PAYMENT_REFUNDED', aggregateType: 'payment', aggregateId: referred.sourcePaymentId, payload: { fixture: true },
      deduplicationKey: `fixture-referred-refund-${id}`, processingDeadLetteredAt: new Date(),
    } });
    expect(await reserve(target.id,inviter.customerId)).toBeNull();
  });

  it('blocks pending refund evidence and rolls back the entire hold when checkout aborts', async () => {
    const c = await customer('rollback');
    const target = await order(c.customerId,'rollback');
    await expect(db.$transaction(async tx => {
      expect(await reserveLoyaltyForOrderIn(tx,input(target.id,c.customerId),env)).not.toBeNull();
      throw new Error('fixture checkout abort');
    },serial)).rejects.toThrow('fixture checkout abort');
    const rows = await db.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total FROM "LoyaltyRedemptionReservation" WHERE "orderId" = ${target.id}`;
    expect(rows[0].total).toBe(0n);
    await db.outboxEvent.create({ data: {
      topic: 'PAYMENT_REFUNDED', aggregateType: 'payment', aggregateId: c.sourcePaymentId, payload: { fixture: true },
      deduplicationKey: `fixture-refund-${id}`,
    } });
    expect(await reserve(target.id,c.customerId)).toBeNull();
  });
  const audit = new AuditLogService(db);
  const inventory = {
    releaseReservationsForOrder: async () => 0,
    releaseReservationsForOrderFromExpiry: async () => 0,
    consumeReservationsForOrder: async () => 0,
  } as never;
  const commands = new OrderCommandService(db, audit, inventory);
  async function pending(customerId: string, label: string) {
    const target = await order(customerId, label);
    expect(await reserve(target.id, customerId)).not.toBeNull();
    return target;
  }
  it('releases exactly once through actual customer cancellation and worker expiry', async () => {
    const { customerId } = await customer('commands');
    const target = await pending(customerId, 'cancel-command');
    const command = { requestId: randomUUID(), idempotencyKey: randomUUID() };
    const cancel = () => commands.cancelAsCustomer(customerId, target.id, command);
    expect(await cancel()).toEqual(await cancel());
    expect((await account.account(customerId)).balance).toBe('15');
    const expired = await pending(customerId, 'expiry-command');
    await db.order.update({ where: { id: expired.id }, data: { reservationExpiresAt: new Date(0) } });
    expect(await commands.expireAbandonedOrderAsSystem(expired.id, randomUUID())).toBe(true);
    expect(await commands.expireAbandonedOrderAsSystem(expired.id, randomUUID())).toBe(false);
    expect((await account.account(customerId)).balance).toBe('15');
  });

  it('preserves a hold during ambiguous payment, consumes once on verification and flags cash refunds', async () => {
    const { customerId } = await customer('callback');
    const target = await pending(customerId, 'callback');
    const authority = 'fixture-' + randomUUID();
    const p = await db.payment.create({ data: {
      orderId: target.id, provider: 'zarinpal', amount: 4500n, status: 'PENDING', gatewayEnvironment: 'live',
      authority, idempotencyKey: randomUUID(), idempotencyFingerprint: 'b'.repeat(64),
    } });
    await db.order.update({ where: { id: target.id }, data: { reservationExpiresAt: new Date(0) } });
    expect(await commands.expireAbandonedOrderAsSystem(target.id, randomUUID())).toBe(false);
    let confirmed = false;
    const verification = new PaymentVerificationService(db, {
      verify: async () => confirmed ? { status: 'verified', referenceId: 'fixture-' + id } : { status: 'ambiguous' },
    } as never, { providerName: 'zarinpal', mode: 'live' } as never, audit, inventory);
    const callback = () => verification.verify({ authority, requestId: randomUUID(), status: 'OK' });
    await callback();
    const read = () => db.loyaltyRedemptionReservation.findUniqueOrThrow({ where: { orderId: target.id } });
    expect((await read()).state).toBe('RESERVED');
    confirmed = true;
    await Promise.all([callback(), callback()]);
    expect(await read()).toMatchObject({ state: 'CONSUMED', paymentId: p.id });
    const service = new AdminPaymentRefundService(db, audit);
    for (const amountMinorUnits of ['500', '4000']) {
      const input = { amountMinorUnits, paymentId: p.id, actorId: customerId, requestId: randomUUID(),
        gatewayReferenceId: randomUUID(), reason: 'Fixture refund evidence', idempotencyKey: randomUUID() };
      await service.record(input);
      await service.record(input);
      const evidence = await db.auditLog.findFirstOrThrow({ where: { requestId: input.requestId, action: 'payment.refund.recorded' } });
      expect(evidence.after).toMatchObject({ loyaltyRestoration: 'REVIEW_REQUIRED' });
    }
    expect((await read()).state).toBe('CONSUMED');
    expect((await account.account(customerId)).balance).toBe('5');
    expect(await db.refund.count({ where: { paymentId: p.id } })).toBe(2);
  });
});
