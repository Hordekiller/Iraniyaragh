/**
 * Committed, synthetic-only acceptance probe for the inactive internal quote
 * candidate. Never discovered by normal unit/integration CI. The explicit
 * database guard and fresh-state check are required before writing fixtures.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/database/prisma.service';
import { assertIsolatedTestDatabase } from '../src/test/database-url.guard';
import { ConfiguredShippingQuoteAdapter } from '../src/modules/orders/configured-shipping-quote.adapter';
import { cartInclude, pricingLines } from '../src/modules/orders/cart-view';
import { promotionsService } from '../src/modules/promotions/promotions.service';
import { revalidateDynamicShippingQuoteCandidate, writeDynamicShippingQuoteCandidate } from '../src/modules/orders/dynamic-shipping-quote-writer';

import { seedShippingDynamicFixture, sourceUrl } from './shipping-dynamic-synthetic-fixture';

const prisma = new PrismaService();
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 };

describe('committed PostgreSQL dynamic shipping candidate acceptance', () => {
  beforeAll(async () => {
    const guarded = assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    const url = new URL(guarded.databaseUrl);
    if (process.env.SHIPPING_DYNAMIC_COMMITTED_TEST !== '1' || guarded.databaseName !== 'shipping_dynamic_candidate_test' ||
      url.hostname !== '127.0.0.1' || !url.port || (url.searchParams.get('schema') ?? 'public') !== 'public') {
      throw new Error('Refusing fixture writes; require a fresh dedicated loopback shipping_dynamic_candidate_test DB and explicit opt-in.');
    }
    await prisma.$connect();
    const counts = await Promise.all([prisma.user.count(), prisma.customer.count(), prisma.product.count(), prisma.shippingMethod.count(),
      prisma.shippingPackageRevision.count(), prisma.shippingTariffRevision.count(), prisma.promotion.count(), prisma.shippingQuote.count(), prisma.shippingQuoteEvidence.count(),
      prisma.order.count(), prisma.payment.count(), prisma.shipment.count(), prisma.invoiceDocument.count()]);
    if (counts.some(count => count !== 0)) throw new Error('Refusing fixture writes: dedicated database is not fresh.');
  });
  afterAll(async () => { await prisma.$disconnect(); });
  afterEach(() => vi.unstubAllEnvs());

  it('commits real quote+typed evidence, rejects stale facts, and rolls back a failed evidence insert without creating any order or payment', async () => {
    const f = await seedShippingDynamicFixture(prisma);
    vi.stubEnv('SHIPPING_V2_DYNAMIC_ENABLED', 'false');
    vi.stubEnv('SHIPPING_V2_DYNAMIC_METHOD_CODE', f.method.code);
    vi.stubEnv('SHIPPING_V2_ORIGIN_PROVINCE_ID', 'province-a');
    vi.stubEnv('SHIPPING_V2_ORIGIN_CITY_ID', 'origin-a');
    vi.stubEnv('SHIPPING_V2_COMMERCIAL_POLICY_REVISION', f.commercialPolicyRevision);
    vi.stubEnv('SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS', f.tariff.id);
    const candidate = { userId: f.user.id, address: f.address, capability };
    await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(await prisma.shippingQuote.count()).toBe(0);
    vi.stubEnv('SHIPPING_V2_DYNAMIC_ENABLED', 'true');
    await expect(writeDynamicShippingQuoteCandidate(prisma, { ...candidate, capability: { ...capability, quoteContractVersion: 1 } })).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(await prisma.shippingQuote.count()).toBe(0);

    const quote = await writeDynamicShippingQuoteCandidate(prisma, candidate);
    const persisted = await prisma.shippingQuote.findUniqueOrThrow({ where: { id: quote.id }, include: { evidence: true } });
    expect(persisted).toMatchObject({ mode: 'DYNAMIC', amount: 2500n, subtotal: 4000n, promotionDiscount: 2500n,
      shippingDiscount: 2500n, orderId: null, consumedAt: null, methodCode: f.method.code, expiresAt: f.authorityExpiresAt });
    expect(persisted.evidence).toMatchObject({ quoteId: quote.id, orderId: null, fingerprintVersion: 1,
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/), tariffRevision: f.tariff.id, packagingRevision: f.pkg.id,
      geographyRevision: f.geography.version, actualGrams: 600n, volumetricGrams: 898n, chargeableGrams: 900n,
      tareGrams: 100n, maxShippingRials: 10000n, expiresAt: quote.expiresAt,
      costBreakdown: [{ key: 'CARRIER_RATE', amountRials: '2000' }, { key: 'PACKAGING', amountRials: '500' }],
    });
    expect(persisted.expiresAt.getTime() - persisted.evidence!.issuedAt.getTime()).toBeGreaterThan(0);
    expect(persisted.expiresAt.getTime() - persisted.evidence!.issuedAt.getTime()).toBeLessThanOrEqual(15 * 60 * 1000);
    expect(await prisma.shippingQuote.count()).toBe(1);
    expect(await prisma.shippingQuoteEvidence.count()).toBe(1);

    // Designating an otherwise active fixed method without an approved
    // dynamic tariff must not silently reinterpret its fixed amount.
    vi.stubEnv('SHIPPING_V2_DYNAMIC_METHOD_CODE', f.otherMethod.code);
    await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(await prisma.shippingQuote.count()).toBe(1);
    vi.stubEnv('SHIPPING_V2_DYNAMIC_METHOD_CODE', f.method.code);

    const validate = (quoteId: string, now = new Date(), customerId = f.customer.id) =>
      prisma.$transaction(tx => revalidateDynamicShippingQuoteCandidate(tx, { quoteId, customerId, address: f.address, capability, now }),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await expect(validate(quote.id)).resolves.toMatchObject({ id: quote.id, expiresAt: quote.expiresAt, consumedAt: null });
    await expect(validate(quote.id, new Date(), 'synthetic-other-owner')).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    await expect(validate(quote.id, quote.expiresAt)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    const fixed = new ConfiguredShippingQuoteAdapter(prisma);
    await expect(prisma.$transaction(tx => fixed.requireValidQuote(tx, {
      quoteId: quote.id, customerId: f.customer.id, cartId: f.cart.id, cartVersion: f.cart.version, now: new Date(), address: f.address,
    }))).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });

    // Legacy alternative remains available while the designated method is
    // omitted from the old preview, even though its stored amount is active.
    const legacy = await fixed.previewForUser(f.user.id, f.address);
    expect(legacy.data.shipping.map(q => q.method)).toEqual([f.otherMethod.code]);
    expect(legacy.data.shipping[0].amount.amount).toBe('1234');
    expect(await prisma.shippingQuote.count({ where: { mode: null } })).toBe(1);

    // Fault injection is restricted to this fresh, dedicated disposable DB:
    // fail after the first write and demonstrate real transaction rollback.
    await prisma.$executeRawUnsafe("CREATE FUNCTION shipping_candidate_fixture_fail_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic evidence insert failure'; END; $$");
    try {
      await prisma.$executeRawUnsafe('CREATE TRIGGER shipping_candidate_fixture_failure BEFORE INSERT ON "ShippingQuoteEvidence" FOR EACH ROW EXECUTE FUNCTION shipping_candidate_fixture_fail_evidence()');
      try {
        await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toThrow();
        expect(await prisma.shippingQuote.count()).toBe(2);
        expect(await prisma.shippingQuoteEvidence.count()).toBe(1);
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER shipping_candidate_fixture_failure ON "ShippingQuoteEvidence"');
      }
    } finally {
      await prisma.$executeRawUnsafe('DROP FUNCTION shipping_candidate_fixture_fail_evidence()');
    }

    // Same-version content change (not a new version). The stored approved
    // tariff's hash must invalidate both new requests and original quotes.
    await prisma.deliveryGeographyRevision.update({ where: { version: f.geography.version }, data: { sourceUrl: sourceUrl + '/changed' } });
    await expect(validate(quote.id)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(await prisma.shippingQuote.count()).toBe(2);
    await prisma.deliveryGeographyRevision.update({ where: { version: f.geography.version }, data: { sourceUrl } });
    await expect(validate(quote.id)).resolves.toMatchObject({ id: quote.id, expiresAt: quote.expiresAt });

    // A plausible mixed physical order and an actual free-shipping promotion
    // must never make an ineligible restricted SKU eligible for this method.
    const mixedLine = await prisma.$transaction(async tx => {
      const row = await tx.cartItem.create({ data: { cartId: f.cart.id, variantId: f.restrictedVariant.id, quantity: 1 } });
      await tx.cart.update({ where: { id: f.cart.id }, data: { version: { increment: 1 } } });
      return row;
    });
    const mixedCart = await prisma.cart.findUniqueOrThrow({ where: { id: f.cart.id }, include: cartInclude() });
    const promotionOnly = await promotionsService.price(prisma, { customerId: f.customer.id,
      lines: pricingLines(mixedCart), shipping: 2500n, shippingMethodCode: f.method.code,
      destination: f.address.destination, couponCode: null, now: new Date() });
    expect(promotionOnly.result.shippingDiscount).toBe(2500n);
    expect(promotionOnly.result.applied.some(rule => rule.promotionId === f.promotion.id)).toBe(true);
    await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    await expect(validate(quote.id)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    expect(await prisma.shippingQuote.count({ where: { mode: 'DYNAMIC' } })).toBe(1);
    expect(await prisma.shippingQuoteEvidence.count()).toBe(1);
    await prisma.$transaction([
      prisma.cartItem.delete({ where: { id: mixedLine.id } }),
      prisma.cart.update({ where: { id: f.cart.id }, data: { version: { increment: 1 } } }),
    ]);

    // Change cart through one transaction with its corresponding version.
    await prisma.$transaction([
      prisma.cartItem.update({ where: { id: f.item.id }, data: { quantity: 3 } }),
      prisma.cart.update({ where: { id: f.cart.id }, data: { version: { increment: 1 } } }),
    ]);
    await expect(validate(quote.id)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    const latest = await writeDynamicShippingQuoteCandidate(prisma, candidate);
    expect(latest).toMatchObject({ cartVersion: f.cart.version + 3, subtotal: 6000n, amount: 2500n, shippingDiscount: 2500n });
    await expect(validate(latest.id)).resolves.toMatchObject({ id: latest.id });

    await prisma.productVariant.update({ where: { id: f.variant.id }, data: { weightGrams: 350, version: { increment: 1 } } });
    const changedSku = await prisma.productVariant.findUniqueOrThrow({ where: { id: f.variant.id } });
    expect(changedSku.logisticsMeasuredAt).toBeNull();
    expect(changedSku.packingMeasuredAt).toBeNull();
    await expect(validate(latest.id)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    await expect(writeDynamicShippingQuoteCandidate(prisma, candidate)).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });

    expect(await prisma.shippingQuote.count()).toBe(3);
    expect(await prisma.shippingQuote.count({ where: { mode: 'DYNAMIC' } })).toBe(2);
    expect(await prisma.shippingQuoteEvidence.count()).toBe(2);
    expect(await prisma.shippingQuote.count({ where: { OR: [{ consumedAt: { not: null } }, { orderId: { not: null } }] } })).toBe(0);
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.invoiceDocument.count()).toBe(0);
    expect(await prisma.shipment.count()).toBe(0);
    expect(await prisma.stockReservation.count()).toBe(0);
    expect((await prisma.shippingMethod.findUniqueOrThrow({ where: { id: f.method.id } })).amount).toBe(9999n);
    expect((await prisma.shippingMethod.findUniqueOrThrow({ where: { id: f.otherMethod.id } })).amount).toBe(1234n);
    expect((await prisma.promotion.findUniqueOrThrow({ where: { id: f.promotion.id } })).usedCount).toBe(0);
  });
});
