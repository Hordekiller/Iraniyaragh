import { describe, expect, it } from 'vitest';
import { fingerprintShippingQuoteEvidence, type ShippingQuoteEvidence, type ShippingEvidenceResult } from './shipping-quote-evidence';

const now = new Date('2026-12-22T18:00:00Z');
const measured = new Date('2026-12-21T18:00:00Z');
const tariffStart = new Date('2026-12-01T00:00:00Z');
const tariffEnd = new Date('2027-01-01T00:00:00Z');
const firstLine: ShippingQuoteEvidence['skuLines'][number] = {
  variantId: 'v-a', sku: 'sku-a', variantVersion: 5, quantity: 2, unitPriceRials: 1000n,
  measurementStatus: 'VERIFIED', measuredAt: measured, unitWeightGrams: 200n,
  dimensions: { lengthMm: 100, widthMm: 40, heightMm: 20 }, shippingClass: 'STANDARD',
};
const secondLine: ShippingQuoteEvidence['skuLines'][number] = {
  variantId: 'v-b', sku: 'sku-b', variantVersion: 7, quantity: 1, unitPriceRials: 3000n,
  measurementStatus: 'VERIFIED', measuredAt: measured, unitWeightGrams: 500n,
  dimensions: { lengthMm: 700, widthMm: 40, heightMm: 20 }, shippingClass: 'LONG',
};
const evidence: ShippingQuoteEvidence = {
  customerId: 'customer-fixture', cartId: 'cart-fixture', cartVersion: 10, addressHash: 'a'.repeat(64), methodCode: 'verified-manual',
  revisions: { methodPolicy: 'method-1', tariff: 'tariff-1', packaging: 'pack-1', carrier: 'carrier-1', pricing: 'catalog-sale-price-v1' },
  geography: { revision: 3, snapshotSha256: 'a'.repeat(64), origin: { provinceId: 'alborz', cityId: 'karaj' }, destination: { provinceId: 'tehran', cityId: 'tehran-city' } },
  skuLines: [firstLine, secondLine],
  parcel: {
    count: 1, packageCode: 'long-box', outer: { lengthMm: 750, widthMm: 200, heightMm: 100 },
    tareGrams: 100n, actualGrams: 1000n, volumetricGrams: 3000n, chargeableGrams: 3000n, classes: ['STANDARD', 'LONG'],
  },
  rate: { kind: 'MANUAL', tariffStartsAt: tariffStart, tariffEndsAt: tariffEnd },
  financial: {
    subtotalRials: 5000n, maxShippingRials: 2000n, grossShippingRials: 1500n,
    itemDiscountRials: 500n, shippingDiscountRials: 200n, totalDiscountRials: 700n, netShippingRials: 1300n, grandTotalRials: 5800n,
    charges: [{ key: 'CARRIER_RATE', amountRials: 1200n }, { key: 'PACKAGING', amountRials: 300n }],
    promotions: [
      { promotionId: 'promo-a', promotionVersion: 1, couponId: null, tradeOnly: false, itemDiscountRials: 500n, shippingDiscountRials: 0n,
        allocations: [{ variantId: 'v-a', amountRials: 300n }, { variantId: 'v-b', amountRials: 200n }] },
      { promotionId: 'promo-b', promotionVersion: 2, couponId: 'coupon-fixture', tradeOnly: false,
        itemDiscountRials: 0n, shippingDiscountRials: 200n, allocations: [] },
    ],
  },
};
function success(result: ShippingEvidenceResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result;
}
const fingerprint = (value: ShippingQuoteEvidence, issued = now, checked = now) =>
  fingerprintShippingQuoteEvidence(value, issued, checked);

describe('fingerprintShippingQuoteEvidence', () => {
  it('creates a digest and 15-minute TTL without exposing raw context or resetting TTL on recheck', () => {
    const actual = success(fingerprint(evidence));
    expect(actual.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    // Golden digest for v1 before activation, now including the geography snapshot SHA.
    expect(actual.fingerprint).toBe('5ea4d88b4b10c70cadab3a52d9116bd754483fd312b81b9d97e9ba097f540abc');
    expect(actual.expiresAt.toISOString()).toBe('2026-12-22T18:15:00.000Z');
    expect(Object.keys(actual).sort()).toEqual(['expiresAt', 'fingerprint', 'ok']);
    expect(fingerprint(evidence, now, new Date(now.getTime() + 1000))).toEqual(actual);
    expect(fingerprint(evidence, now, new Date(now.getTime() + 900000))).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(success(fingerprint(evidence, new Date(now.getTime() + 1), new Date(now.getTime() + 1))).fingerprint).not.toBe(actual.fingerprint);
  });

  it('is deterministic across array and object ordering without mutating input', () => {
    const reversed: ShippingQuoteEvidence = {
      ...evidence, skuLines: [...evidence.skuLines].reverse(),
      revisions: { pricing: 'catalog-sale-price-v1', carrier: 'carrier-1', packaging: 'pack-1', tariff: 'tariff-1', methodPolicy: 'method-1' },
      parcel: { ...evidence.parcel, classes: [...evidence.parcel.classes].reverse() },
      financial: { ...evidence.financial, charges: [...evidence.financial.charges].reverse(),
        promotions: [...evidence.financial.promotions].reverse().map(p => ({ ...p, allocations: [...p.allocations].reverse() })) },
    };
    expect(fingerprint(reversed)).toEqual(fingerprint(evidence));
    expect(reversed.skuLines[0].variantId).toBe('v-b');
    expect(reversed.financial.promotions[0].promotionId).toBe('promo-b');
  });

  it('binds per-SKU edit and measurement evidence even when cart version and subtotal have not changed', () => {
    const original = success(fingerprint(evidence)).fingerprint;
    for (const edited of [
      { ...firstLine, variantVersion: 6 },
      { ...firstLine, measuredAt: new Date(measured.getTime() + 1000) },
      { ...firstLine, dimensions: { ...firstLine.dimensions, lengthMm: 101 } },
      { ...firstLine, sku: 'changed-sku' },
    ]) {
      expect(success(fingerprint({ ...evidence, skuLines: [edited, secondLine] })).fingerprint).not.toBe(original);
    }
    const offsettingPrices = { ...evidence, skuLines: [
      { ...firstLine, unitPriceRials: 1100n }, { ...secondLine, unitPriceRials: 2800n },
    ] };
    expect(success(fingerprint(offsettingPrices)).fingerprint).not.toBe(original);
    const changedQuantity: ShippingQuoteEvidence = {
      ...evidence,
      skuLines: [{ ...firstLine, quantity: 3 }, secondLine],
      parcel: { ...evidence.parcel, actualGrams: 1200n },
      financial: { ...evidence.financial, subtotalRials: 6000n, grandTotalRials: 6800n },
    };
    expect(success(fingerprint(changedQuantity)).fingerprint).not.toBe(original);
  });

  it('binds customer, cart, cart version, address hash, method, geography and every policy revision', () => {
    const original = success(fingerprint(evidence)).fingerprint;
    const variants: ShippingQuoteEvidence[] = [
      { ...evidence, customerId: 'other-fixture' },
      { ...evidence, cartId: 'another-cart' },
      { ...evidence, cartVersion: 11 },
      { ...evidence, addressHash: 'b'.repeat(64) },
      { ...evidence, methodCode: 'other-method' },
      { ...evidence, geography: { ...evidence.geography, revision: 4 } },
      { ...evidence, geography: { ...evidence.geography, snapshotSha256: 'b'.repeat(64) } },
      { ...evidence, geography: { ...evidence.geography, origin: { provinceId: 'alborz', cityId: 'other-city' } } },
      { ...evidence, geography: { ...evidence.geography, destination: { provinceId: 'tehran', cityId: 'other-city' } } },
      ...Object.keys(evidence.revisions).map(key => ({ ...evidence, revisions: { ...evidence.revisions, [key]: 'revision-2' } })),
    ];
    for (const changed of variants) expect(success(fingerprint(changed)).fingerprint).not.toBe(original);
  });

  it('binds packing choices, chargeable weight and exact charge breakdown', () => {
    const original = success(fingerprint(evidence)).fingerprint;
    for (const changed of [
      { ...evidence, parcel: { ...evidence.parcel, packageCode: 'different-box' } },
      { ...evidence, parcel: { ...evidence.parcel, chargeableGrams: 3500n } },
      { ...evidence, financial: { ...evidence.financial, charges: [
        { key: 'CARRIER_RATE', amountRials: 1100n }, { key: 'PACKAGING', amountRials: 400n },
      ] } },
    ]) {
      expect(success(fingerprint(changed)).fingerprint).not.toBe(original);
    }
  });

  it('binds promotion versions, applied identity and allocation even when total discount is unchanged', () => {
    const original = success(fingerprint(evidence)).fingerprint;
    const p = evidence.financial.promotions[0], q = evidence.financial.promotions[1];
    const variants = [
      [{ ...p, promotionVersion: p.promotionVersion + 1 }, q],
      [{ ...p, promotionId: 'another-promo' }, q],
      [{ ...p, allocations: [{ variantId: 'v-a', amountRials: 200n }, { variantId: 'v-b', amountRials: 300n }] }, q],
      [p, { ...q, couponId: 'another-coupon' }],
    ];
    for (const promotions of variants) {
      expect(success(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions } })).fingerprint).not.toBe(original);
    }
  });

  it('caps TTL at tariff end and provider expiry, rejects invalid windows and expired policy', () => {
    const tariffEnding = { ...evidence, rate: { ...evidence.rate, tariffEndsAt: new Date(now.getTime() + 300000) } };
    expect(success(fingerprint(tariffEnding)).expiresAt.getTime()).toBe(now.getTime() + 300000);
    const provider: ShippingQuoteEvidence = { ...tariffEnding, rate: {
      kind: 'PROVIDER', tariffStartsAt: tariffStart, tariffEndsAt: tariffEnding.rate.tariffEndsAt,
      providerCode: 'provider-fixture', providerReferenceHash: 'c'.repeat(64), providerExpiresAt: new Date(now.getTime() + 60000),
    } };
    expect(success(fingerprint(provider)).expiresAt.getTime()).toBe(now.getTime() + 60000);
    expect(fingerprint(provider, now, new Date(now.getTime() + 60000))).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(fingerprint(tariffEnding, now, tariffEnding.rate.tariffEndsAt)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(fingerprint({ ...evidence, rate: { ...evidence.rate, tariffEndsAt: now } })).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(fingerprint({ ...evidence, rate: { ...evidence.rate, tariffStartsAt: new Date(now.getTime() + 1) } })).toEqual({ ok: false, reason: 'NOT_EFFECTIVE' });
    expect(fingerprint({ ...evidence, rate: { ...evidence.rate, tariffEndsAt: tariffStart } })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint(evidence, new Date(now.getTime() + 1), now)).toEqual({ ok: false, reason: 'INVALID_TIME' });
  });

  it('rejects duplicate variants, SKU identities, charges, promotions, coupons and line allocations', () => {
    expect(fingerprint({ ...evidence, skuLines: [firstLine, { ...secondLine, variantId: firstLine.variantId }] })).toEqual({
      ok: false, reason: 'DUPLICATE_EVIDENCE',
    });
    expect(fingerprint({ ...evidence, skuLines: [firstLine, { ...secondLine, sku: firstLine.sku }] })).toEqual({ ok: false, reason: 'DUPLICATE_EVIDENCE' });
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial,
      charges: [evidence.financial.charges[0], evidence.financial.charges[0]] } })).toEqual({ ok: false, reason: 'DUPLICATE_EVIDENCE' });
    const first = evidence.financial.promotions[0], second = evidence.financial.promotions[1];
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions: [first, first] } })).toEqual({ ok: false, reason: 'DUPLICATE_EVIDENCE' });
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions: [{ ...first, couponId: second.couponId }, second] } })).toEqual({
      ok: false, reason: 'DUPLICATE_EVIDENCE',
    });
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions: [
      { ...first, allocations: [first.allocations[0], first.allocations[0]] }, second,
    ] } })).toEqual({ ok: false, reason: 'DUPLICATE_EVIDENCE' });
  });

  it('rejects missing policy, unknown/raw extra fields, unknown SKU evidence and quantities outside existing cart limits', () => {
    expect(fingerprint({ ...evidence, revisions: { ...evidence.revisions, packaging: '' } })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint({ ...evidence, addressHash: 'raw address text' })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint({ ...evidence, rawAddress: 'fixture-only-unknown-field' } as ShippingQuoteEvidence)).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, measurementStatus: 'UNVERIFIED' } as unknown as typeof firstLine, secondLine] })).toEqual({
      ok: false, reason: 'UNKNOWN_MEASUREMENTS',
    });
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, unitWeightGrams: 0n }, secondLine] })).toEqual({ ok: false, reason: 'UNKNOWN_MEASUREMENTS' });
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, measuredAt: new Date(now.getTime() + 1) }, secondLine] })).toEqual({
      ok: false, reason: 'UNKNOWN_MEASUREMENTS',
    });
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, quantity: 0 }, secondLine] })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, quantity: 1000000 }, secondLine] })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    expect(fingerprint({ ...evidence, skuLines: [] })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
  });

  it('rejects inconsistent package weight, classes, count, charge and promotion allocation arithmetic', () => {
    for (const parcel of [
      { ...evidence.parcel, actualGrams: 999n }, { ...evidence.parcel, chargeableGrams: 2000n },
      { ...evidence.parcel, classes: ['STANDARD'] as const }, { ...evidence.parcel, count: 2 } as unknown as ShippingQuoteEvidence['parcel'],
    ]) expect(fingerprint({ ...evidence, parcel })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    for (const financial of [
      { ...evidence.financial, subtotalRials: 5001n }, { ...evidence.financial, grossShippingRials: 1499n },
      { ...evidence.financial, maxShippingRials: 1499n }, { ...evidence.financial, totalDiscountRials: 701n },
      { ...evidence.financial, netShippingRials: 1299n }, { ...evidence.financial, grandTotalRials: 5801n },
    ]) expect(fingerprint({ ...evidence, financial })).toEqual({ ok: false, reason: 'FINANCIAL_MISMATCH' });
    const p = evidence.financial.promotions[0];
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions: [
      { ...p, itemDiscountRials: 2100n, allocations: [{ variantId: 'v-a', amountRials: 2100n }] },
    ] } })).toEqual({ ok: false, reason: 'FINANCIAL_MISMATCH' });
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, promotions: [
      { ...p, allocations: [{ variantId: 'unknown-variant', amountRials: 500n }] },
    ] } })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
  });

  it('uses exact BigInt decimal evidence, rejects numeric overflow, and supports full shipping discount without zero gross', () => {
    const max = 9223372036854775807n;
    expect(fingerprint({ ...evidence, skuLines: [{ ...firstLine, unitPriceRials: max }, secondLine] })).toEqual({ ok: false, reason: 'NUMERIC_LIMIT_EXCEEDED' });
    const freeShipping: ShippingQuoteEvidence = { ...evidence, financial: { ...evidence.financial,
      shippingDiscountRials: 1500n, totalDiscountRials: 2000n, netShippingRials: 0n, grandTotalRials: 4500n,
      promotions: [evidence.financial.promotions[0], { ...evidence.financial.promotions[1], shippingDiscountRials: 1500n }],
    } };
    expect(fingerprint(freeShipping).ok).toBe(true);
    expect(fingerprint({ ...evidence, financial: { ...evidence.financial, grossShippingRials: 0n } })).toEqual({ ok: false, reason: 'INVALID_EVIDENCE' });
    const largeA = 9007199254740993n, largeB = 9007199254740994n;
    const large = (unitPriceRials: bigint): ShippingQuoteEvidence => ({
      ...evidence, skuLines: [{ ...firstLine, unitPriceRials }, secondLine],
      financial: { ...evidence.financial, subtotalRials: unitPriceRials * 2n + 3000n, grandTotalRials: unitPriceRials * 2n + 3800n },
    });
    expect(success(fingerprint(large(largeA))).fingerprint).not.toBe(success(fingerprint(large(largeB))).fingerprint);
  });
});
