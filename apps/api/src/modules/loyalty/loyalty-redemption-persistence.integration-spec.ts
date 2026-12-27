import { InventoryService } from '../inventory/inventory.service';
import { InvoiceDraftService } from '../invoices/invoice-draft.service';
import { ConfiguredShippingQuoteAdapter } from '../orders/configured-shipping-quote.adapter';
import { CheckoutService } from '../orders/checkout.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { EMPTY_AXIS_SIGNATURE } from '../catalog/variant-identifiers';
import { vi } from 'vitest';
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

  it('redeems an exact approved percentage via checkout, preserving stale-quote and replay boundaries', async () => {
    const { customerId } = await customer('percent');
    const service = new LoyaltyService(db, new CatalogIdempotencyService(db), audit);
    const checkout = new CheckoutService(db, audit, new ConfiguredShippingQuoteAdapter(db));
    const product = await db.product.create({ data: { name: 'Fixture', slug: 'fixture-' + id, status: 'ACTIVE' } });
    const sku = 'FX-' + id.toUpperCase();
    const variant = await db.productVariant.create({ data: { productId: product.id, sku, skuKey: sku, combinationSignature: EMPTY_AXIS_SIGNATURE,
      salePrice: 100005n, status: 'ACTIVE', isActive: true } });
    const warehouse = await db.warehouse.create({ data: { code: sku, name: 'Fixture' } });
    const location = await db.warehouseLocation.create({ data: { warehouseId: warehouse.id, code: 'X', name: 'X' } });
    await db.inventoryBalance.create({ data: { warehouseId: warehouse.id, locationId: location.id, variantId: variant.id, onHand: 2, available: 2 } });
    await db.cart.create({ data: { customerId, items: { create: { variantId: variant.id, quantity: 1 } } } });
    await db.shippingMethod.upsert({ where: { code: 'STANDARD' }, update: {}, create: {
      code: 'STANDARD', title: 'Fixture', amount: 50000n, policyRevision: 'fixture' } });
    const address = { provinceCode: 'teh', city: 'تهران', address: 'خیابان آزادی، پلاک ۱۰', postalCode: '۱۲۳۴۵۶۷۸۹۰',
      recipient: 'گیرنده آزمون', mobile: '۰۹۱۲۳۴۵۶۷۸۹' };
    const shippingQuoteId = (await checkout.previewForUser(customerId, address)).data.shipping[0].quoteId;
    const terms = { enabled: true, tiers: [{ percent: 10, points: '12' }], capIrr: '9000', minimumIrr: '100000',
      stacking: 'NONE', excludedVariantIds: [], earnedExpiry: 'NO_AUTOMATIC_EXPIRY', refund: 'MANUAL_REVIEW' };
    const expectedVersion = (await service.redemptionSettings()).version;
    const approve = (version: number, nextTerms: unknown = terms) =>
      service.approveTiers(customerId, randomUUID(), { expectedVersion: version, terms: nextTerms });
    await approve(expectedVersion);
    vi.stubEnv('LOYALTY_PERCENT_REDEMPTION_ENABLED', 'true');
    vi.stubEnv('PAYMENT_PROVIDER_MODE', 'live');
    try {
      const options = () => service.options(customerId, shippingQuoteId);
      const [old] = await options();
      expect(old).toMatchObject({ points: '12', discountIrr: '9000', payableIrr: '141005' });
      await approve(expectedVersion + 1, { ...terms, tiers: [{ percent: 10, points: '12', capIrr: '7000' }] });
      const key = randomUUID();
      const buy = (redemptionKey: string) => checkout.createForUser(customerId, { address, shippingQuoteId, redemptionKey }, key, randomUUID());
      await expect(buy(old.key)).rejects.toMatchObject({ status: 409 });
      const [fresh] = await options();
      expect(fresh).toMatchObject({ points: '12', discountIrr: '7000', payableIrr: '143005' });
      const approved = await db.loyaltyTierRevision.findUniqueOrThrow({ where: { version: fresh.version } });
      // Even an internal writer cannot use the older global ceiling instead
      // of the lower approved tier cap. All other money evidence is coherent.
      await expect(db.$transaction(tx => tx.order.create({ data: {
        number: 'LOYALTY-' + id + '-forged-cap', customerId, status: 'DRAFT',
        subtotal: 100005n, shipping: 50000n, discount: 9000n, grandTotal: 141005n,
        addressSnapshot: { fixture: true }, shippingMethod: 'STANDARD', shippingMethodTitle: 'Fixture',
        shippingPolicyRevision: 'fixture', pricePolicyRevision: 'fixture',
        reservationExpiresAt: new Date(Date.now() + 60_000),
        loyaltyRedemptionReservation: { create: {
          tierVersion: fresh.version, tierPercent: 10, termsDigest: approved.digest,
          checkoutFingerprint: 'b'.repeat(64), points: 12n, discountIrr: 9000n,
          eligibleGoodsIrr: 100005n, payableBeforeLoyaltyIrr: 150005n, paymentIrr: 141005n,
        } },
      } }), serial)).rejects.toThrow(/Unapproved percentage redemption/u);
      expect(await db.loyaltyRedemptionReservation.count({ where: { customerId } })).toBe(0);
      const [first, second] = await Promise.all([buy(fresh.key), buy(fresh.key)]);
      expect(first).toEqual(second);
      expect(await buy(fresh.key)).toEqual(first);
      await expect(buy(old.key)).rejects.toMatchObject({ status: 409 });
      const hold = await db.loyaltyRedemptionReservation.findFirstOrThrow({ where: { customerId } });
      expect(hold).toMatchObject({ tierPercent: 10, discountIrr: 7000n, paymentIrr: 143005n, state: 'RESERVED' });
      expect((await service.account(customerId)).balance).toBe('3');
      const source = await db.order.findUniqueOrThrow({ where: { id: hold.orderId } });
      const drafts = new InvoiceDraftService(db, audit, {} as never, new ConfiguredShippingQuoteAdapter(db));
      const { draft } = await drafts.fromOrder(customerId, randomUUID(), source.id,
        { expectedOrderVersion: source.version, note: null }, randomUUID());
      expect(draft.globalDiscount.amount).toBe('7000');
      expect(source.grandTotal).toBe(source.subtotal + source.shipping - BigInt(draft.globalDiscount.amount));
      const stock = new InventoryService(db, audit);
      await new OrderCommandService(db, audit, stock).cancelAsCustomer(customerId, hold.orderId, { idempotencyKey: randomUUID(), requestId: randomUUID() });
      expect((await service.account(customerId)).balance).toBe('15');
      expect((await db.inventoryBalance.findFirstOrThrow({ where: { variantId: variant.id } })).reserved).toBe(0);
      const cart = await db.cart.findUniqueOrThrow({ where: { customerId } });
      await db.cart.update({ where: { id: cart.id }, data: { version: { increment: 1 }, items: { create: { variantId: variant.id, quantity: 1 } } } });
      const nextId = (await checkout.previewForUser(customerId, address)).data.shipping[0].quoteId;
      const [next] = await service.options(customerId, nextId);
      await expect(checkout.createForUser(customerId, { address, shippingQuoteId: nextId, redemptionKey: fresh.key },
        randomUUID(), randomUUID())).rejects.toMatchObject({ status: 409 });
      const place = () => checkout.createForUser(customerId, { address, shippingQuoteId: nextId, redemptionKey: next.key }, randomUUID(), randomUUID());
      const outcomes = await Promise.allSettled([place(), place()]);
      expect(outcomes.filter(row => row.status === 'fulfilled')).toHaveLength(1);
      const active = await db.loyaltyRedemptionReservation.findFirstOrThrow({ where: { customerId, state: 'RESERVED' } });
      const authority = randomUUID();
      await db.payment.create({ data: { orderId: active.orderId, provider: 'zarinpal', amount: active.paymentIrr, status: 'PENDING',
        gatewayEnvironment: 'live', authority, idempotencyKey: randomUUID(), idempotencyFingerprint: 'c'.repeat(64) } });
      vi.stubEnv('LOYALTY_PERCENT_REDEMPTION_ENABLED', 'false');
      const verification = new PaymentVerificationService(db, { verify: async () => ({ status: 'verified', referenceId: 'tier-' + id }) } as never,
        { providerName: 'zarinpal', mode: 'live' } as never, audit, stock);
      const verify = () => verification.verify({ authority, status: 'OK', requestId: randomUUID() });
      await Promise.all([verify(), verify()]);
      expect(await db.loyaltyRedemptionReservation.count({ where: { customerId, state: 'CONSUMED' } })).toBe(1);
      expect((await service.account(customerId)).balance).toBe('3');
      expect((await db.inventoryBalance.findFirstOrThrow({ where: { variantId: variant.id } })).onHand).toBe(1);
    } finally { vi.unstubAllEnvs(); }
  });
});
