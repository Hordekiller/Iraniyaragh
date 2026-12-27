import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { ConfiguredShippingQuoteAdapter } from './configured-shipping-quote.adapter';
import { checkoutAddressHash, normalizeCheckoutAddress } from './checkout-address';

const prisma = new PrismaService();
const rollback = new Error('rollback successful shipping evidence test fixture');
const address = normalizeCheckoutAddress({
  provinceCode: 'TEH', city: 'تهران', address: 'نشانی آزمون', postalCode: '1234567890',
  recipient: 'گیرنده آزمایشی', mobile: '09123456789',
});

async function fixture(tx: Prisma.TransactionClient) {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 20);
  const user = await tx.user.create({ data: {
    email: `shipping-evidence-${suffix}@example.test`, status: 'ACTIVE', isEmailVerified: true, createdAt: new Date(Date.now() - 60000), emailVerifiedAt: new Date(),
  } });
  const customer = await tx.customer.create({ data: { userId: user.id, mobile: `+989${suffix.replace(/\D/g, '').padEnd(9, '0').slice(0, 9)}` } });
  const cart = await tx.cart.create({ data: { customerId: customer.id } });
  const method = await tx.shippingMethod.create({ data: {
    code: `evidence-${suffix}`, title: 'Synthetic evidence test', amount: 1500n, policyRevision: 'method-rev-1', isActive: true,
  } });
  const issuedAt = new Date(Date.now() - 1000);
  const expiresAt = new Date(issuedAt.getTime() + 15 * 60 * 1000);
  const quoteData = {
    customerId: customer.id, cartId: cart.id, cartVersion: cart.version, shippingMethodId: method.id,
    methodCode: method.code, methodTitle: method.title, addressHash: checkoutAddressHash(address),
    subtotal: 5000n, amount: 1500n, promotionDiscount: 700n, shippingDiscount: 200n,
    policyRevision: method.policyRevision, pricePolicyRevision: 'catalog-sale-price-v1', createdAt: issuedAt, expiresAt,
  };
  const evidenceData = {
    fingerprintVersion: 1, fingerprint: 'a'.repeat(64), issuedAt, expiresAt,
    tariffRevision: 'tariff-rev-1', packagingRevision: 'pack-rev-1', carrierPolicyRevision: 'carrier-rev-1',
    geographyRevision: 3, originProvinceId: 'alborz', originCityId: 'karaj', destinationProvinceId: 'tehran', destinationCityId: 'tehran-city',
    rateKind: 'MANUAL' as const, tariffStartsAt: new Date(issuedAt.getTime() - 86400000),
    tariffEndsAt: new Date(issuedAt.getTime() + 86400000),
    packageCode: 'long-box', outerLengthMm: 750, outerWidthMm: 200, outerHeightMm: 100,
    tareGrams: 100n, actualGrams: 1000n, volumetricGrams: 3000n, chargeableGrams: 3000n,
    shippingClasses: ['LONG', 'STANDARD'], maxShippingRials: 2000n,
    costBreakdown: [{ key: 'CARRIER_RATE', amountRials: '1200' }, { key: 'PACKAGING', amountRials: '300' }],
  };
  return { suffix, customer, cart, method, quoteData, evidenceData };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function dynamicQuote(tx: Prisma.TransactionClient, f: Fixture) {
  const quote = await tx.shippingQuote.create({ data: { ...f.quoteData, mode: 'DYNAMIC' } });
  const evidence = await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: quote.id } });
  return { quote, evidence };
}
async function addSyntheticNotice(tx: Prisma.TransactionClient, evidenceId: string) {
  return tx.shippingQuoteNoticeEvidence.create({ data: {
    quoteEvidenceId: evidenceId, pricingMode: 'ESTIMATED', customerCommitment: 'STANDARD',
    policyRevision: 'synthetic-fixture-policy', policySha256: 'a'.repeat(64),
    locale: 'fa-IR', title: 'آزمایشی', body: 'نمونه داخلی و غیرقابل نمایش',
    purpose: 'QUOTE_NOTICE_ONLY', ackRequired: true,
  } });
}
async function matchingOrder(tx: Prisma.TransactionClient, f: Fixture, overrides: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
  return tx.order.create({ data: {
    number: `EV-${f.suffix}`, customerId: f.customer.id, status: 'DRAFT',
    subtotal: 5000n, shipping: 1500n, discount: 700n, grandTotal: 5800n, addressSnapshot: { fixture: true },
    shippingMethod: f.method.code, shippingMethodTitle: f.method.title,
    shippingPolicyRevision: f.method.policyRevision, pricePolicyRevision: 'catalog-sale-price-v1',
    reservationExpiresAt: f.quoteData.expiresAt, ...overrides,
  } });
}
async function prove(action: (tx: Prisma.TransactionClient) => Promise<void>) {
  await expect(prisma.$transaction(async tx => {
    await action(tx);
    // Validate real deferred constraint triggers before rolling back successful
    // fixtures, including immutable consumed records, without disabling guards.
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
    throw rollback;
  })).rejects.toBe(rollback);
}

describe.sequential('Dynamic shipping quote evidence persistence (inactive foundation)', () => {
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it('keeps ordinary legacy fixed quotes, consumption and deletion compatible', async () => {
    await prove(async tx => {
      const f = await fixture(tx);
      const old = await tx.shippingQuote.create({ data: f.quoteData });
      expect(old.mode).toBeNull();
      const order = await matchingOrder(tx, f);
      await tx.shippingQuote.update({ where: { id: old.id }, data: { consumedAt: new Date(), orderId: order.id } });
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      expect(await tx.shippingQuoteEvidence.count({ where: { quoteId: old.id } })).toBe(0);
      await tx.cart.delete({ where: { id: f.cart.id } });
      expect(await tx.shippingQuote.findUnique({ where: { id: old.id } })).toBeNull();
      expect(await tx.order.findUnique({ where: { id: order.id } })).not.toBeNull();
    });
  });
  it('permits dynamic quote and evidence only together, with original TTL and canonical monetary evidence', async () => {
    await prove(async tx => {
      const f = await fixture(tx);
      const { quote, evidence } = await dynamicQuote(tx, f);
      await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      expect(quote.mode).toBe('DYNAMIC');
      expect(evidence.expiresAt.getTime() - evidence.issuedAt.getTime()).toBe(900000);
      expect(evidence.costBreakdown).toEqual(f.evidenceData.costBreakdown);
      expect(evidence.providerReferenceHash).toBeNull();
    });
  });
  it('rejects a dynamic marker lacking evidence at commit, and rejects evidence on a fixed quote', async () => {
    await expect(prisma.$transaction(async tx => {
      const f = await fixture(tx);
      await tx.shippingQuote.create({ data: { ...f.quoteData, mode: 'DYNAMIC' } });
    })).rejects.toThrow();
    await expect(prisma.$transaction(async tx => {
      const f = await fixture(tx);
      const quote = await tx.shippingQuote.create({ data: f.quoteData });
      await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: quote.id } });
    })).rejects.toThrow();
  });
  it('rejects direct creation of detached unconsumed evidence', async () => {
    await expect(prisma.$transaction(async tx => {
      const f = await fixture(tx);
      await tx.shippingQuoteEvidence.create({ data: f.evidenceData });
    })).rejects.toThrow();
  });
  it('rejects malformed, duplicate, non-decimal, missing carrier and mismatched cost evidence', async () => {
    const invalid = [
      [{ key: 'CARRIER_RATE', amountRials: '1200', raw: 'unexpected-field' }],
      [{ key: 'CARRIER_RATE', amountRials: 1500 }],
      [{ key: 'CARRIER_RATE', amountRials: '1500.0' }],
      [{ key: 'CARRIER_RATE', amountRials: '750' }, { key: 'CARRIER_RATE', amountRials: '750' }],
      [{ key: 'PACKAGING', amountRials: '1500' }],
      [{ key: 'CARRIER_RATE', amountRials: '1499' }],
      [{ key: 'CARRIER_RATE', amountRials: '9223372036854775807' }, { key: 'PACKAGING', amountRials: '1' }],
    ];
    for (const costBreakdown of invalid) {
      await expect(prisma.$transaction(async tx => {
        const f = await fixture(tx);
        const quote = await tx.shippingQuote.create({ data: { ...f.quoteData, mode: 'DYNAMIC' } });
        await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: quote.id, costBreakdown } });
      })).rejects.toThrow();
    }
  });
  it('checks evidence expiry against original issuance and raw provider reference is not accepted', async () => {
    await prove(async tx => {
      const f = await fixture(tx);
      const providerExpiresAt = new Date(f.evidenceData.issuedAt.getTime() + 60000);
      const quote = await tx.shippingQuote.create({ data: { ...f.quoteData, expiresAt: providerExpiresAt, mode: 'DYNAMIC' } });
      const evidence = await tx.shippingQuoteEvidence.create({ data: {
        ...f.evidenceData, quoteId: quote.id, rateKind: 'PROVIDER', providerCode: 'provider-fixture',
        providerReferenceHash: 'b'.repeat(64), providerExpiresAt, expiresAt: providerExpiresAt,
      } });
      expect(evidence.expiresAt.getTime() - evidence.issuedAt.getTime()).toBe(60000);
    });
    for (const change of [
      { expiresAt: new Date(Date.now() + 3600000) },
      { rateKind: 'PROVIDER' as const, providerCode: 'provider-fixture', providerReferenceHash: 'not-a-hash', providerExpiresAt: new Date(Date.now() + 60000) },
      { providerCode: 'provider-fixture' },
      { shippingClasses: ['STANDARD', 'LONG'] },
      { packageCode: 'raw address text' },
    ]) {
      await expect(prisma.$transaction(async tx => {
        const f = await fixture(tx);
        const quote = await tx.shippingQuote.create({ data: { ...f.quoteData, mode: 'DYNAMIC' } });
        await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: quote.id, ...change } });
      })).rejects.toThrow();
    }
  });
  it('rejects a dynamic discount split whose item component exceeds the cart subtotal', async () => {
    await expect(prisma.$transaction(async tx => {
      const f = await fixture(tx);
      const quote = await tx.shippingQuote.create({ data: {
        ...f.quoteData, promotionDiscount: 5500n, shippingDiscount: 0n, mode: 'DYNAMIC',
      } });
      await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: quote.id } });
    })).rejects.toThrow();
  });
  it('current fixed adapter rejects even a matching dynamic quote before attempting consumption', async () => {
    const adapter = new ConfiguredShippingQuoteAdapter(prisma);
    await prove(async tx => {
      const f = await fixture(tx);
      const { quote } = await dynamicQuote(tx, f);
      await expect(adapter.requireValidQuote(tx, {
        quoteId: quote.id, customerId: f.customer.id, cartId: f.cart.id,
        cartVersion: f.cart.version, address, now: new Date(),
      })).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
      expect((await tx.shippingQuote.findUniqueOrThrow({ where: { id: quote.id } })).consumedAt).toBeNull();
    });
  });
  it('database still rejects rollback to a pre-V2 writer without atomic order evidence', async () => {
    let validatedByLegacyRules = false;
    let consumedByOldWriter = false;
    await expect(prisma.$transaction(async tx => {
      const f = await fixture(tx);
      const { quote } = await dynamicQuote(tx, f);
      // Simulate the older binary, before it knew about the DYNAMIC marker.
      // This intentionally bypasses the new application's early rejection and
      // proves that rollback protection remains enforced in the database.
      const old = await tx.shippingQuote.findUniqueOrThrow({
        where: { id: quote.id }, include: { shippingMethod: true },
      });
      const checkAt = new Date();
      expect(old.customerId).toBe(f.customer.id);
      expect(old.cartId).toBe(f.cart.id);
      expect(old.cartVersion).toBe(f.cart.version);
      expect(old.consumedAt).toBeNull();
      expect(old.orderId).toBeNull();
      expect(old.expiresAt > checkAt).toBe(true);
      expect(old.addressHash).toBe(checkoutAddressHash(address));
      expect(old.shippingMethod.isActive).toBe(true);
      expect(old.methodCode).toBe(old.shippingMethod.code);
      expect(old.methodTitle).toBe(old.shippingMethod.title);
      expect(old.amount).toBe(old.shippingMethod.amount);
      expect(old.policyRevision).toBe(old.shippingMethod.policyRevision);
      validatedByLegacyRules = true;
      const order = await matchingOrder(tx, f);
      const consumed = await tx.shippingQuote.updateMany({
        where: { id: quote.id, consumedAt: null, orderId: null },
        data: { consumedAt: new Date(), orderId: order.id },
      });
      expect(consumed.count).toBe(1);
      consumedByOldWriter = true;
      // No evidence order link, exactly like the old adapter+checkout path.
    })).rejects.toThrow();
    expect(validatedByLegacyRules).toBe(true);
    expect(consumedByOldWriter).toBe(true);
  });
  it('rejects dynamic consumption without notice or with an acknowledgement from another actor', async () => {
    for (const unrelatedActor of [false, true]) {
      await expect(prisma.$transaction(async tx => {
        const f = await fixture(tx);
        const { quote, evidence } = await dynamicQuote(tx, f);
        if (unrelatedActor) await addSyntheticNotice(tx, evidence.id);
        const order = await matchingOrder(tx, f);
        const consumedAt = new Date();
        await tx.shippingQuote.update({ where: { id: quote.id }, data: { consumedAt, orderId: order.id } });
        await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { orderId: order.id } });
        if (unrelatedActor) {
          const other = await tx.user.create({ data: { email: 'wrong-' + f.suffix + '@example.test', status: 'ACTIVE' } });
          await tx.shippingQuoteNoticeEvidence.update({ where: { quoteEvidenceId: evidence.id }, data: {
            acknowledgedAt: consumedAt, ackActorId: other.id, ackRequestId: 'wrong-actor',
          } });
        }
        await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      })).rejects.toThrow(unrelatedActor ? /Notice acknowledgement owner mismatch/ : /Dynamic order evidence lacks the required notice acknowledgement/);
    }
  });
  it.each([false, true])('preserves consumed order evidence on cart cascade (constraints immediate=%s)', async immediate => {
    await prove(async tx => {
      const f = await fixture(tx);
      const { quote, evidence } = await dynamicQuote(tx, f);
      await addSyntheticNotice(tx, evidence.id);
      const order = await matchingOrder(tx, f);
      const consumedAt = new Date();
      await tx.shippingQuote.update({ where: { id: quote.id }, data: { consumedAt, orderId: order.id } });
      await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { orderId: order.id } });
      await tx.shippingQuoteNoticeEvidence.update({ where: { quoteEvidenceId: evidence.id }, data: {
        acknowledgedAt: consumedAt, ackActorId: f.customer.userId, ackRequestId: 'synthetic-consumption',
      } });
      if (immediate) await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      await tx.cart.delete({ where: { id: f.cart.id } });
      expect(await tx.shippingQuote.findUnique({ where: { id: quote.id } })).toBeNull();
      const archived = await tx.shippingQuoteEvidence.findUniqueOrThrow({ where: { id: evidence.id } });
      expect(archived).toMatchObject({ quoteId: null, orderId: order.id, fingerprint: evidence.fingerprint,
        expiresAt: evidence.expiresAt, costBreakdown: evidence.costBreakdown });
      expect((await tx.order.findUniqueOrThrow({ where: { id: order.id } })).shipping).toBe(1500n);
      expect(await tx.shippingQuoteNoticeEvidence.findUniqueOrThrow({ where: { quoteEvidenceId: evidence.id } }))
        .toMatchObject({ acknowledgedAt: consumedAt, ackActorId: f.customer.userId, ackRequestId: 'synthetic-consumption' });
    });
  });
  it.each([false, true])('prunes unconsumed evidence through expiry and cart cascade (constraints immediate=%s)', async immediate => {
    await prove(async tx => {
      const f = await fixture(tx);
      const issuedAt = new Date(Date.now() - 30 * 60 * 1000);
      const expiresAt = new Date(issuedAt.getTime() + 900000);
      const old = await tx.shippingQuote.create({ data: { ...f.quoteData, createdAt: issuedAt, expiresAt } });
      const estimate = await tx.shippingQuote.create({ data: { ...f.quoteData, createdAt: issuedAt, expiresAt, mode: 'DYNAMIC' } });
      const evidence = await tx.shippingQuoteEvidence.create({ data: { ...f.evidenceData, quoteId: estimate.id, issuedAt, expiresAt } });
      const current = await dynamicQuote(tx, f);
      if (immediate) await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
      const pruned = await tx.shippingQuote.deleteMany({
        where: { customerId: f.customer.id, consumedAt: null, expiresAt: { lte: new Date() } },
      });
      expect(pruned.count).toBe(2);
      expect(await tx.shippingQuote.findUnique({ where: { id: old.id } })).toBeNull();
      expect(await tx.shippingQuoteEvidence.findUnique({ where: { id: evidence.id } })).toBeNull();
      expect(await tx.shippingQuoteEvidence.findUnique({ where: { id: current.evidence.id } })).not.toBeNull();
      await tx.cart.delete({ where: { id: f.cart.id } });
      expect(await tx.shippingQuoteEvidence.findUnique({ where: { id: current.evidence.id } })).toBeNull();
    });
  });
  it('rejects quote repricing/mode change, independent evidence deletion and inconsistent linked order', async () => {
    for (const action of ['quote-amount', 'quote-mode', 'evidence-change', 'evidence-delete', 'order-mismatch'] as const) {
      await expect(prisma.$transaction(async tx => {
        const f = await fixture(tx);
        const { quote, evidence } = await dynamicQuote(tx, f);
        switch (action) {
          case 'quote-amount':
            await tx.shippingQuote.update({ where: { id: quote.id }, data: { amount: 1550n } });
            break;
          case 'quote-mode':
            await tx.shippingQuote.update({ where: { id: quote.id }, data: { mode: 'FIXED' } });
            break;
          case 'evidence-change':
            await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { tariffRevision: 'another-tariff' } });
            break;
          case 'evidence-delete':
            await tx.shippingQuoteEvidence.delete({ where: { id: evidence.id } });
            break;
          case 'order-mismatch': {
            const order = await matchingOrder(tx, f, { shipping: 1600n, grandTotal: 5900n });
            await tx.shippingQuote.update({ where: { id: quote.id }, data: { consumedAt: new Date(), orderId: order.id } });
            await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { orderId: order.id } });
            break;
          }
        }
      })).rejects.toThrow();
    }
  });
  it('rejects deletion of consumed evidence or detachment from an extant quote', async () => {
    for (const action of ['delete', 'detach'] as const) {
      await expect(prisma.$transaction(async tx => {
        const f = await fixture(tx);
        const { quote, evidence } = await dynamicQuote(tx, f);
        const order = await matchingOrder(tx, f);
        await tx.shippingQuote.update({ where: { id: quote.id }, data: { consumedAt: new Date(), orderId: order.id } });
        await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { orderId: order.id } });
        if (action === 'delete') await tx.shippingQuoteEvidence.delete({ where: { id: evidence.id } });
        else await tx.shippingQuoteEvidence.update({ where: { id: evidence.id }, data: { quoteId: null } });
      })).rejects.toThrow();
    }
  });
});
