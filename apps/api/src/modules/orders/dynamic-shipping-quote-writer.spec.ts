import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma, ShippingMethod } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import type { PrismaService } from '../../database/prisma.service';
import type { PricedCartRow } from './cart-view';
import { calculateDynamicManualRate } from './manual-dynamic-shipping-rate';
import { promotionsService } from '../promotions/promotions.service';
import { normalizeCheckoutAddress } from './checkout-address';
import { revalidateDynamicShippingQuoteCandidate, writeDynamicShippingQuoteCandidate } from './dynamic-shipping-quote-writer';

vi.mock('./manual-dynamic-shipping-rate', async importOriginal => ({
  ...await importOriginal<typeof import('./manual-dynamic-shipping-rate')>(), calculateDynamicManualRate: vi.fn(),
}));
vi.mock('../promotions/promotions.service', () => ({
  promotionsService: { price: vi.fn() },
}));
vi.mock('./delivery-geography.service', () => ({ verifyDeliveryDestination: vi.fn() }));

const now = new Date('2026-12-22T13:00:00Z');
const capability = { quoteContractVersion: 2, noticeFormatVersion: 1 };
const address = normalizeCheckoutAddress({ provinceCode: 'TEH', city: 'test-city', address: 'test address', postalCode: '1234567890',
  recipient: 'test recipient', mobile: '09123456789', destination: { version: 7, provinceId: 'p2', cityId: 'c2' } } satisfies CheckoutAddress);
const method = { id: 'method-id', code: 'manual', title: 'Manual', policyRevision: 'policy-v1', isActive: true } as ShippingMethod;
const cart = { id: 'cart-id', version: 2, couponIntent: null, items: [{
  variantId: 'variant-1', quantity: 2, variant: { id: 'variant-1', sku: 'sku1', version: 3, salePrice: 2000n,
    logisticsMeasuredAt: new Date('2026-12-21T12:00:00Z'), weightGrams: 250, lengthMm: 70, widthMm: 40, heightMm: 30,
    productId: 'product-1', product: { categoryId: 'category-1', brandId: null } },
}] } as unknown as PricedCartRow & { couponIntent: null };
function fixtures(hash = 'a'.repeat(64)) {
  const candidate = { geography: { version: 7, sha256: hash },
    tariff: { id: 'tariff-id', packageRevisionId: 'pkg-id', startsAt: new Date('2026-12-21T00:00:00Z'), endsAt: new Date('2026-12-22T13:10:00Z') },
    parcel: { packageCode: 'box', outer: { lengthMm: 220, widthMm: 170, heightMm: 120 }, tareGrams: 100n },
    weight: { actualGrams: 600n, volumetricGrams: 898n, chargeableGrams: 900n },
    rate: { amountRials: 2500n, breakdown: { carrierRateRials: 2000n, separateCharges: [{ key: 'PACKAGING', amountRials: 500n }] },
      evidence: { maxQuoteAmountRials: 10000n, validUntil: new Date('2026-12-22T13:10:00Z') } } };
  vi.mocked(calculateDynamicManualRate).mockResolvedValue({ ok: true, candidate } as unknown as Awaited<ReturnType<typeof calculateDynamicManualRate>>);
  vi.mocked(promotionsService.price).mockResolvedValue({
    subtotal: 4000n, result: { applied: [{ promotionId: 'promotion-1', couponId: null, itemDiscount: 100n,
      shippingDiscount: 2500n, allocations: [{ variantId: 'variant-1', amount: 100n }] }],
      itemDiscount: 100n, shippingDiscount: 2500n, totalDiscount: 2600n },
  } as unknown as Awaited<ReturnType<typeof promotionsService.price>>);
}

function storage() {
  let persisted: Record<string, unknown> | undefined;
  const created = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    persisted = { ...data, id: 'quote-id', consumedAt: null, orderId: null, shippingMethod: method };
    return persisted;
  });
  const evidence = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    persisted = { ...persisted, evidence: { ...data, orderId: null } };
  });
  const read = vi.fn(async () => persisted);
  const tx = { customer: { findUnique: vi.fn().mockResolvedValue({ id: 'customer-1' }) },
    cart: { findUnique: vi.fn().mockResolvedValue(cart) }, shippingMethod: { findUnique: vi.fn().mockResolvedValue(method) },
    promotion: { findMany: vi.fn().mockResolvedValue([{ id: 'promotion-1', version: 4 }]) },
    shippingQuote: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }), create: created, findUnique: read }, shippingQuoteEvidence: { create: evidence } };
  const transaction = vi.fn(async (run: (transaction: typeof tx) => Promise<unknown>) => run(tx));
  return { tx: tx as unknown as Prisma.TransactionClient, prisma: { $transaction: transaction } as unknown as PrismaService,
    transaction, created, evidence, read, promotion: tx.promotion };
}
describe('internal dynamic quote candidate writer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv('SHIPPING_V2_DYNAMIC_ENABLED', 'true');
    vi.stubEnv('SHIPPING_V2_DYNAMIC_METHOD_CODE', 'manual');
    vi.stubEnv('SHIPPING_V2_ORIGIN_PROVINCE_ID', 'p1');
    vi.stubEnv('SHIPPING_V2_ORIGIN_CITY_ID', 'c1');
    vi.stubEnv('SHIPPING_V2_COMMERCIAL_POLICY_REVISION', 'synthetic-policy-v1');
    vi.stubEnv('SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS', 'tariff-id');
    fixtures();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.clearAllMocks(); });
  it('rejects disabled, invalid or non-V2 input before starting a DB transaction', async () => {
    const s = storage();
    for (const unsupported of [null, {}, { ...capability, quoteContractVersion: 1 }, { ...capability, extra: true }]) {
      await expect(writeDynamicShippingQuoteCandidate(s.prisma, { userId: 'user-1', address, capability: unsupported })).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    }
    vi.stubEnv('SHIPPING_V2_DYNAMIC_ENABLED', 'false');
    await expect(writeDynamicShippingQuoteCandidate(s.prisma, { userId: 'user-1', address, capability })).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(s.transaction).not.toHaveBeenCalled();
  });
  it('writes exact original expiring quote and immutable evidence in a single serializable transaction, including free-shipping discount', async () => {
    const s = storage();
    const quote = await writeDynamicShippingQuoteCandidate(s.prisma, { userId: 'user-1', address, capability });
    expect(s.transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'Serializable' }));
    expect(s.created).toHaveBeenCalledWith({ data: expect.objectContaining({
      mode: 'DYNAMIC', customerId: 'customer-1', cartVersion: 2, subtotal: 4000n, amount: 2500n,
      promotionDiscount: 2600n, shippingDiscount: 2500n, expiresAt: new Date('2026-12-22T13:10:00Z'),
    }) });
    expect(s.evidence).toHaveBeenCalledWith({ data: expect.objectContaining({
      quoteId: 'quote-id', fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/), issuedAt: now,
      expiresAt: new Date('2026-12-22T13:10:00Z'), actualGrams: 600n, chargeableGrams: 900n,
      tariffRevision: 'tariff-id', packagingRevision: 'pkg-id', geographyRevision: 7,
      costBreakdown: [{ key: 'CARRIER_RATE', amountRials: '2000' }, { key: 'PACKAGING', amountRials: '500' }],
    }) });
    expect(quote.id).toBe('quote-id');
  });
  it('revalidates same original issuedAt, rejects same-version changed geography, stale promotion, wrong owner and expiry', async () => {
    const s = storage();
    await writeDynamicShippingQuoteCandidate(s.prisma, { userId: 'user-1', address, capability });
    const input = { quoteId: 'quote-id', customerId: 'customer-1', address, now: new Date('2026-12-22T13:05:00Z'), capability };
    await expect(revalidateDynamicShippingQuoteCandidate(s.tx, input)).resolves.toMatchObject({ id: 'quote-id' });
    await expect(revalidateDynamicShippingQuoteCandidate(s.tx, { ...input, customerId: 'other' })).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    await expect(revalidateDynamicShippingQuoteCandidate(s.tx, { ...input, now: new Date('2026-12-22T13:10:00Z') })).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    fixtures('b'.repeat(64));
    await expect(revalidateDynamicShippingQuoteCandidate(s.tx, input)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
    fixtures();
    s.promotion.findMany.mockResolvedValueOnce([{ id: 'promotion-1', version: 5 }]);
    await expect(revalidateDynamicShippingQuoteCandidate(s.tx, input)).rejects.toMatchObject({ response: { code: 'SHIPPING_QUOTE_CHANGED' } });
  });
  it('does not write a zero/invalid fallback when the rate cannot be confirmed', async () => {
    const s = storage();
    vi.mocked(calculateDynamicManualRate).mockResolvedValue({ ok: false, reason: 'UNAVAILABLE' });
    await expect(writeDynamicShippingQuoteCandidate(s.prisma, { userId: 'user-1', address, capability })).rejects.toMatchObject({ response: { code: 'SHIPPING_UNAVAILABLE' } });
    expect(s.created).not.toHaveBeenCalled();
    expect(s.evidence).not.toHaveBeenCalled();
  });
});
