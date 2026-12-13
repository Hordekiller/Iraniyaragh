import { describe, expect, it } from 'vitest';
import { evaluatePromotions, normalizeCouponCode, type EngineLine, type EnginePromotion } from './promotion-engine';

const line = (variantId: string, unit: number, qty: number, o: Partial<EngineLine> = {}): EngineLine => ({
  variantId, productId: `p-${variantId}`, categoryIds: ['c1', 'root'], brandId: 'b1', unitPrice: BigInt(unit), quantity: qty, ...o,
});
const promo = (o: Partial<EnginePromotion>): EnginePromotion => ({
  id: 'a', couponId: null, name: 'n', kind: 'PERCENTAGE', percentBp: 1000, amount: null, maxDiscount: null,
  minOrder: null, maxOrder: null, stackable: false, priority: 100, targets: [], ...o,
});
const lines = [line('v1', 1000, 2), line('v2', 500, 1)]; // 2500

describe('promotion engine', () => {
  it('percentage rounds half-up once and is capped', () => {
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ percentBp: 1001 })] }).totalDiscount).toBe(250n); // 250.25
    expect(evaluatePromotions({ lines: [line('v1', 5, 1)], shipping: 0n, candidates: [promo({ percentBp: 1000 })] }).totalDiscount).toBe(1n); // .5 -> 1
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ maxDiscount: 100n })] }).totalDiscount).toBe(100n);
  });
  it('fixed cart never exceeds eligible total and allocations sum exactly', () => {
    const r = evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ kind: 'FIXED_CART', amount: 9999n })] });
    expect(r.totalDiscount).toBe(2500n);
    expect(r.applied[0]!.allocations.reduce((s, a) => s + a.amount, 0n)).toBe(2500n);
    const odd = evaluatePromotions({ lines: [line('a', 1, 1), line('b', 1, 1), line('c', 1, 1)], shipping: 0n, candidates: [promo({ kind: 'FIXED_CART', amount: 2n })] });
    expect(odd.applied[0]!.allocations.reduce((s, a) => s + a.amount, 0n)).toBe(2n);
  });
  it('fixed item applies per unit on eligible SKU only', () => {
    const r = evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ kind: 'FIXED_ITEM', amount: 100n, targets: [{ type: 'VARIANT', targetId: 'v1', exclude: false }] })] });
    expect(r.totalDiscount).toBe(200n);
  });
  it('category/brand/product targets and excludes', () => {
    const l = [line('v1', 1000, 1, { categoryIds: ['c1'] }), line('v2', 1000, 1, { categoryIds: ['c2'], brandId: 'b2' })];
    const t = (type: "PRODUCT" | "VARIANT" | "CATEGORY" | "BRAND", targetId: string, exclude = false) => promo({ targets: [{ type, targetId, exclude }] });
    expect(evaluatePromotions({ lines: l, shipping: 0n, candidates: [t('CATEGORY', 'c1')] }).totalDiscount).toBe(100n);
    expect(evaluatePromotions({ lines: l, shipping: 0n, candidates: [t('BRAND', 'b2')] }).totalDiscount).toBe(100n);
    expect(evaluatePromotions({ lines: l, shipping: 0n, candidates: [t('PRODUCT', 'p-v2', true)] }).totalDiscount).toBe(100n);
    expect(evaluatePromotions({ lines: l, shipping: 0n, candidates: [t('CATEGORY', 'zzz')] }).totalDiscount).toBe(0n);
  });
  it('min and max order bounds', () => {
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ minOrder: 2501n })] }).totalDiscount).toBe(0n);
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ minOrder: 2500n })] }).totalDiscount).toBe(250n);
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [promo({ maxOrder: 2499n })] }).totalDiscount).toBe(0n);
  });
  it('free shipping discounts only shipping', () => {
    const r = evaluatePromotions({ lines, shipping: 700n, candidates: [promo({ kind: 'FREE_SHIPPING', percentBp: null })] });
    expect(r.shippingDiscount).toBe(700n);
    expect(r.itemDiscount).toBe(0n);
  });
  it('counts only eligible units and applies a restricted shipping rule only to its own method', () => {
    const rule = promo({
      kind: 'FREE_SHIPPING', shippingMinimumQuantity: 2, shippingMethodCode: 'post',
      targets: [{ type: 'VARIANT', targetId: 'v2', exclude: true }],
    });
    const input = { lines, shipping: 700n, candidates: [rule] };
    expect(evaluatePromotions(input).shippingDiscount).toBe(0n);
    expect(evaluatePromotions({ ...input, shippingMethodCode: 'express' }).shippingDiscount).toBe(0n);
    expect(evaluatePromotions({ ...input, lines: [line('v1', 1000, 1), line('v2', 500, 99)], shippingMethodCode: 'post' }).shippingDiscount).toBe(0n);
    expect(evaluatePromotions({ ...input, shippingMethodCode: 'post' })).toMatchObject({ shippingDiscount: 700n, itemDiscount: 0n });
  });
  it('stackable promos compound on remaining; exclusive competes by best total', () => {
    const a = promo({ id: 'a', stackable: true, percentBp: 1000 });
    const b = promo({ id: 'b', stackable: true, kind: 'FIXED_CART', amount: 100n, priority: 200 });
    const r = evaluatePromotions({ lines, shipping: 0n, candidates: [b, a] });
    expect(r.totalDiscount).toBe(350n);
    const big = promo({ id: 'c', percentBp: 5000 });
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [a, b, big] }).applied.map((p) => p.promotionId)).toEqual(['c']);
    const small = promo({ id: 'd', percentBp: 100 });
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [a, b, small] }).applied.map((p) => p.promotionId)).toEqual(['a', 'b']);
  });
  it('never exceeds payable and is deterministic', () => {
    const c = [promo({ id: 'x', stackable: true, kind: 'FIXED_CART', amount: 2000n }), promo({ id: 'y', stackable: true, kind: 'FIXED_CART', amount: 2000n, priority: 101 })];
    const r1 = evaluatePromotions({ lines, shipping: 0n, candidates: c });
    expect(r1.totalDiscount).toBe(2500n);
    expect(evaluatePromotions({ lines, shipping: 0n, candidates: [...c].reverse() })).toEqual(r1);
  });
  it('normalizes coupon codes', () => {
    expect(normalizeCouponCode(' ab-۱۲ cd_٣ ')).toBe('AB12CD3');
  });
  it('handles zero-priced lines, a single unit and integer boundaries without negative or float amounts', () => {
    const free = evaluatePromotions({ lines: [line('z', 0, 3)], shipping: 500n, candidates: [promo({ kind: 'PERCENTAGE', percentBp: 5000 })] });
    expect(free.totalDiscount).toBe(0n);
    const one = evaluatePromotions({ lines: [line('o', 1, 1)], shipping: 0n, candidates: [promo({ percentBp: 4999 })] });
    expect(one.totalDiscount).toBe(0n); // 0.4999 rounds half-up to 0, never to a fractional rial
    const half = evaluatePromotions({ lines: [line('o', 1, 1)], shipping: 0n, candidates: [promo({ percentBp: 5000 })] });
    expect(half.totalDiscount).toBe(1n);
    const huge = 9_000_000_000_000_000n;
    const big = evaluatePromotions({ lines: [{ ...line('b', 1, 1), unitPrice: huge }], shipping: 0n, candidates: [promo({ percentBp: 10000 })] });
    expect(big.totalDiscount).toBe(huge);
    expect(typeof big.totalDiscount).toBe('bigint');
  });
  it('allocates rounding residue so per-line discounts always sum to the total', () => {
    const three = [line('a', 333, 1), line('b', 333, 1), line('c', 334, 1)];
    const r = evaluatePromotions({ lines: three, shipping: 0n, candidates: [promo({ kind: 'FIXED_CART', amount: 100n })] });
    expect(r.totalDiscount).toBe(100n);
    expect(r.applied[0]!.allocations.reduce((sum, a) => sum + a.amount, 0n)).toBe(100n);
  });
  it('treats lookalike Unicode separators and digits as the same code', () => {
    expect(normalizeCouponCode('save\u200c١٠')).toBe(normalizeCouponCode('SAVE10'));
    expect(normalizeCouponCode('SAVE-10')).toBe('SAVE10');
  });
});

describe('configured sales engine rules', () => {
  it('applies the highest reached quantity tier to the entire matching SKU line', () => {
    const tiered = promo({
      kind: 'TIERED_UNIT_PRICE', percentBp: null,
      targets: [{ type: 'VARIANT', targetId: 'v1', exclude: false }],
      quantityTiers: [{ minimumQuantity: 2, unitPrice: '800' }, { minimumQuantity: 4, unitPrice: '600' }],
    });
    expect(evaluatePromotions({ lines: [line('v1', 1000, 1)], shipping: 0n, candidates: [tiered] }).itemDiscount).toBe(0n);
    expect(evaluatePromotions({ lines: [line('v1', 1000, 3)], shipping: 0n, candidates: [tiered] }).itemDiscount).toBe(600n);
    const result = evaluatePromotions({ lines: [line('v1', 1000, 5), line('v2', 1500, 5)], shipping: 0n, candidates: [tiered] });
    expect(result.applied[0]?.allocations).toEqual([{ variantId: 'v1', amount: 2000n }]);
    expect(evaluatePromotions({ lines: [line('v1', 500, 5)], shipping: 0n, candidates: [tiered] }).itemDiscount).toBe(0n);
  });

  it('charges the configured price for complete sets and excludes surplus quantities', () => {
    const bundle = promo({
      kind: 'FIXED_BUNDLE_PRICE', percentBp: null, amount: 1900n,
      bundleComponents: [{ variantId: 'v1', quantity: 2 }, { variantId: 'v2', quantity: 1 }],
    });
    expect(evaluatePromotions({ lines: [line('v1', 1000, 5)], shipping: 0n, candidates: [bundle] }).itemDiscount).toBe(0n);
    const basket = [line('v1', 1000, 5), line('v2', 500, 2), line('v3', 1000, 1)];
    const result = evaluatePromotions({ lines: basket, shipping: 0n, candidates: [bundle] });
    expect(result.applied[0]?.allocations).toEqual([{ variantId: 'v1', amount: 960n }, { variantId: 'v2', amount: 240n }]);
    expect(evaluatePromotions({ lines: basket, shipping: 0n, candidates: [{ ...bundle, maxDiscount: 800n }] }).itemDiscount).toBe(800n);
    expect(evaluatePromotions({ lines: basket, shipping: 0n, candidates: [{ ...bundle, amount: 2600n }] }).itemDiscount).toBe(0n);
  });

  it('waives shipping only when both the minimum and an included target match', () => {
    const free = promo({ kind: 'FREE_SHIPPING', minOrder: 2000n, targets: [{ type: 'VARIANT', targetId: 'v2', exclude: false }] });
    expect(evaluatePromotions({ lines: [line('v1', 1000, 5)], shipping: 700n, candidates: [free] }).totalDiscount).toBe(0n);
    expect(evaluatePromotions({ lines: [line('v2', 500, 3)], shipping: 700n, candidates: [free] }).totalDiscount).toBe(0n);
    expect(evaluatePromotions({ lines: [line('v2', 500, 4)], shipping: 700n, candidates: [free] }).shippingDiscount).toBe(700n);
  });
});
