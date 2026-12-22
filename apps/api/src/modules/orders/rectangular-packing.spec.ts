import { describe, expect, it } from 'vitest';
import { planRectangularPacking, type PackingDimensions, type PackingPolicy, type PackingSku, type Packaging, type PackingResult } from './rectangular-packing';

const dims = (lengthMm: number, widthMm: number, heightMm: number): PackingDimensions => ({ lengthMm, widthMm, heightMm });
const sku = (overrides: Partial<PackingSku> = {}): PackingSku => ({
  sku: 'normal', quantity: 1, measurementStatus: 'VERIFIED', unitWeightGrams: 250,
  dimensions: dims(70, 40, 30), shippingClass: 'STANDARD',
  orientation: 'FIXED', stacking: 'SINGLE_LAYER_ONLY',
  mixing: { kind: 'SAME_GROUP', group: 'hardware' }, ...overrides,
});
const pkg = (overrides: Partial<Packaging> = {}): Packaging => ({
  code: 'box', inner: dims(200, 150, 100), outer: dims(220, 170, 120), tareGrams: 100,
  maxGrossWeightGrams: 5000, allowedClasses: ['STANDARD', 'LONG', 'HEAVY', 'BULKY', 'FRAGILE'],
  protectsFragile: false, ...overrides,
});
const policy: PackingPolicy = {
  allowedClasses: ['STANDARD', 'LONG', 'HEAVY', 'BULKY', 'FRAGILE'],
  maxOuterDimensions: dims(1000, 1000, 1000), maxGrossWeightGrams: 10000,
  maxUnits: 100, maxParcels: 20, maxSearchSteps: 10000, mode: 'SINGLE_PARCEL_ONLY',
};
const multi: PackingPolicy = { ...policy, mode: 'MULTI_PARCEL_PLANNING' };

function success(result: PackingResult) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

describe('planRectangularPacking', () => {
  it('proves a single normal parcel with exact quantity, tare and chargeable-ready outer dimensions', () => {
    const result = success(planRectangularPacking([sku({ quantity: 3 })], [pkg()], policy));
    expect(result.parcels).toHaveLength(1);
    expect(result.parcels[0]).toMatchObject({
      packageCode: 'box', outer: dims(220, 170, 120), itemWeightGrams: 750n, tareGrams: 100n, grossWeightGrams: 850n,
    });
    expect(result.parcels[0].placements.map(p => p.unitOrdinal).sort()).toEqual([1, 2, 3]);
    expect(result.requiresMultiParcelFulfillment).toBe(false);
    expect(result.totalGrossWeightGrams).toBe(850n);
  });

  it('uses the right approved long package, not merely aggregate volume', () => {
    const rail = sku({ sku: 'rail-700', dimensions: dims(700, 40, 30), shippingClass: 'LONG' });
    const long = pkg({ code: 'long-box', inner: dims(720, 100, 100), outer: dims(740, 120, 120) });
    expect(planRectangularPacking([rail], [pkg()], policy)).toMatchObject({ ok: false, reason: 'NO_PACKAGE_FITS_ITEM' });
    const result = success(planRectangularPacking([sku(), rail], [pkg(), long], policy));
    expect(result.parcels[0].packageCode).toBe('long-box');
    expect(result.parcels[0].placements[0].sku).toBe('rail-700');
  });

  it('honors permitted orientation and does not rotate a fixed or upright-only item onto its side', () => {
    const small = pkg({ inner: dims(80, 120, 70), outer: dims(100, 140, 90) });
    expect(planRectangularPacking([sku({ dimensions: dims(100, 60, 30) })], [small], policy)).toMatchObject({
      ok: false, reason: 'NO_PACKAGE_FITS_ITEM',
    });
    const result = success(planRectangularPacking([sku({ dimensions: dims(100, 60, 30), orientation: 'UPRIGHT_90' })], [small], policy));
    expect(result.parcels[0].placements[0].dimensions).toEqual(dims(60, 100, 30));
    expect(planRectangularPacking([sku({ dimensions: dims(40, 40, 100), orientation: 'UPRIGHT_90' })], [small], policy)).toMatchObject({
      ok: false, reason: 'NO_PACKAGE_FITS_ITEM',
    });
    expect(success(planRectangularPacking([sku({ dimensions: dims(40, 40, 100), orientation: 'ALL_ORTHOGONAL' })], [small], policy))
      .parcels[0].placements[0].dimensions.heightMm).toBe(40);
  });

  it('checks outer carrier limit and inner physical dimensions separately', () => {
    const tooLarge = pkg({ outer: dims(1001, 170, 120) });
    expect(planRectangularPacking([sku()], [tooLarge], policy)).toMatchObject({ ok: false, reason: 'NO_ELIGIBLE_PACKAGE' });
    expect(planRectangularPacking([sku({ dimensions: dims(210, 40, 30) })], [pkg()], policy)).toMatchObject({
      ok: false, reason: 'NO_PACKAGE_FITS_ITEM',
    });
  });
  it('checks both packaging and policy gross weight limits including tare', () => {
    const heavy = sku({ shippingClass: 'HEAVY', unitWeightGrams: 4901 });
    expect(planRectangularPacking([heavy], [pkg()], policy)).toMatchObject({ ok: false, reason: 'NO_PACKAGE_FITS_ITEM' });
    expect(planRectangularPacking([sku({ unitWeightGrams: 500 })], [pkg()], { ...policy, maxGrossWeightGrams: 599 })).toMatchObject({
      ok: false, reason: 'NO_PACKAGE_FITS_ITEM',
    });
    expect(success(planRectangularPacking([sku({ unitWeightGrams: 4900 })], [pkg()], policy)).parcels[0].grossWeightGrams).toBe(5000n);
  });
  it('does not silently infer weight, dimensions or shipping class', () => {
    for (const fields of [{ measurementStatus: 'UNVERIFIED' }, { unitWeightGrams: null }, { dimensions: null }, { shippingClass: null }] as const) {
      expect(planRectangularPacking([sku(fields)], [pkg()], policy)).toMatchObject({ ok: false, reason: 'UNVERIFIED_SKU', sku: 'normal' });
    }
  });
  it.each([0, -1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid measured dimensions and weights (%s)', value => {
    expect(planRectangularPacking([sku({ dimensions: dims(value, 40, 30) })], [pkg()], policy)).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(planRectangularPacking([sku({ unitWeightGrams: value })], [pkg()], policy)).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
  });
  it('requires explicit compatible package classes and refuses restricted goods and mixed fragile items', () => {
    expect(planRectangularPacking([sku({ shippingClass: 'HEAVY' })], [pkg({ allowedClasses: ['STANDARD'] })], policy)).toMatchObject({
      ok: false, reason: 'NO_ELIGIBLE_PACKAGE',
    });
    expect(planRectangularPacking([sku({ shippingClass: 'RESTRICTED' })], [pkg()], {
      ...policy, allowedClasses: ['RESTRICTED'],
    })).toMatchObject({ ok: false, reason: 'UNSUPPORTED_SKU' });
    expect(planRectangularPacking([sku({ shippingClass: 'FRAGILE' })], [pkg()], policy)).toMatchObject({
      ok: false, reason: 'UNSUPPORTED_SKU',
    });
    const fragile = sku({ shippingClass: 'FRAGILE', mixing: { kind: 'DEDICATED' } });
    expect(planRectangularPacking([fragile], [pkg()], policy)).toMatchObject({ ok: false, reason: 'NO_ELIGIBLE_PACKAGE' });
    expect(success(planRectangularPacking([fragile], [pkg({ protectsFragile: true })], policy)).parcels).toHaveLength(1);
  });
  it('does not mix conflicting compatibility groups or dedicated goods', () => {
    const a = sku({ sku: 'a', mixing: { kind: 'SAME_GROUP', group: 'a' } });
    const b = sku({ sku: 'b', mixing: { kind: 'SAME_GROUP', group: 'b' } });
    const c = sku({ sku: 'dedicated', mixing: { kind: 'DEDICATED' } });
    expect(planRectangularPacking([a, b], [pkg()], policy)).toMatchObject({ ok: false, reason: 'SINGLE_PARCEL_UNPROVEN' });
    let result = success(planRectangularPacking([a, b], [pkg()], multi));
    expect(result.parcels).toHaveLength(2);
    expect(result.requiresMultiParcelFulfillment).toBe(true);
    result = success(planRectangularPacking([a, c], [pkg()], multi));
    expect(result.parcels).toHaveLength(2);
    expect(result.parcels.every(p => p.placements.length === 1)).toBe(true);
  });
  it('does not infer stacking even when a SKU could theoretically be stacked', () => {
    const tall = sku({ quantity: 2, dimensions: dims(200, 150, 45), stacking: 'STACKING_ALLOWED' });
    expect(planRectangularPacking([tall], [pkg()], policy)).toMatchObject({ ok: false, reason: 'SINGLE_PARCEL_UNPROVEN' });
    const result = success(planRectangularPacking([tall], [pkg()], multi));
    expect(result.parcels).toHaveLength(2);
    expect(result.parcels.every(p => p.placements.every(x => x.zMm === 0))).toBe(true);
  });
  it('tries a larger single box before multi parcel planning', () => {
    const large = pkg({ code: 'larger', inner: dims(400, 150, 100), outer: dims(420, 170, 120) });
    const result = success(planRectangularPacking([sku({ quantity: 2, dimensions: dims(200, 150, 30) })], [pkg(), large], multi));
    expect(result.parcels).toHaveLength(1);
    expect(result.parcels[0].packageCode).toBe('larger');
    expect(result.requiresMultiParcelFulfillment).toBe(false);
  });
  it('pure multi-package planning preserves every unit and tare but flags current fulfillment incompatibility', () => {
    const full = sku({ quantity: 3, dimensions: dims(200, 150, 30) });
    const result = success(planRectangularPacking([full], [pkg()], multi));
    expect(result.parcels).toHaveLength(3);
    expect(result.totalGrossWeightGrams).toBe(3n * 350n);
    expect(result.requiresMultiParcelFulfillment).toBe(true);
    expect(result.parcels.flatMap(p => p.placements.map(x => x.unitOrdinal)).sort()).toEqual([1, 2, 3]);
    expect(planRectangularPacking([full], [pkg()], { ...multi, maxParcels: 2 })).toMatchObject({ ok: false, reason: 'PARCEL_LIMIT_EXCEEDED' });
  });
  it('is deterministic across caller order and generates non-overlapping in-bounds floor rectangles', () => {
    const items = [sku({ sku: 'a', quantity: 3 }), sku({ sku: 'b', quantity: 2, dimensions: dims(50, 80, 30) })];
    const boxes = [pkg({ code: 'a' }), pkg({ code: 'b' })];
    const res = success(planRectangularPacking(items, boxes, multi));
    expect(planRectangularPacking(items.slice().reverse(), boxes.slice().reverse(), multi)).toEqual(res);
    for (const parcel of res.parcels) {
      for (let i = 0; i < parcel.placements.length; i++) {
        const a = parcel.placements[i];
        expect(a.xMm + a.dimensions.lengthMm).toBeLessThanOrEqual(200);
        expect(a.yMm + a.dimensions.widthMm).toBeLessThanOrEqual(150);
        expect(a.dimensions.heightMm).toBeLessThanOrEqual(100);
        for (const b of parcel.placements.slice(i + 1)) {
          expect(a.xMm + a.dimensions.lengthMm <= b.xMm || b.xMm + b.dimensions.lengthMm <= a.xMm ||
            a.yMm + a.dimensions.widthMm <= b.yMm || b.yMm + b.dimensions.widthMm <= a.yMm).toBe(true);
        }
      }
    }
    expect(res.parcels.flatMap(p => p.placements)).toHaveLength(5);
  });
  it('rejects empty order, duplicate SKU and package identifiers and invalid policy', () => {
    expect(planRectangularPacking([], [pkg()], policy)).toMatchObject({ ok: false, reason: 'EMPTY_ORDER' });
    expect(planRectangularPacking([sku(), sku()], [pkg()], policy)).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(planRectangularPacking([sku()], [pkg(), pkg()], policy)).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(planRectangularPacking([sku()], [], policy)).toMatchObject({ ok: false, reason: 'NO_ELIGIBLE_PACKAGE' });
    expect(planRectangularPacking([sku()], [pkg({ tareGrams: 0 })], policy)).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
    expect(planRectangularPacking([sku()], [pkg()], { ...policy, maxSearchSteps: 100001 })).toMatchObject({ ok: false, reason: 'INVALID_INPUT' });
  });
  it('fails bounded bulk and search exhaustion closed, without partial success', () => {
    expect(planRectangularPacking([sku({ quantity: Number.MAX_SAFE_INTEGER })], [pkg()], multi)).toMatchObject({
      ok: false, reason: 'INPUT_LIMIT_EXCEEDED', searchedSteps: 0,
    });
    expect(planRectangularPacking([sku({ quantity: 3 })], [pkg()], { ...policy, maxSearchSteps: 1 })).toEqual({
      ok: false, reason: 'SEARCH_BUDGET_EXCEEDED', searchedSteps: 1,
    });
    const tooManyPackages = Array.from({ length: 65 }, (_, i) => pkg({ code: `box-${i}` }));
    expect(planRectangularPacking([sku()], tooManyPackages, multi)).toMatchObject({ ok: false, reason: 'INPUT_LIMIT_EXCEEDED' });
  });
  it('compares huge safely represented dimensions and weight sums exactly without overflow', () => {
    const n = Number.MAX_SAFE_INTEGER;
    const huge = pkg({ inner: dims(n, n, n), outer: dims(n, n, n), tareGrams: 1, maxGrossWeightGrams: n });
    const hugePolicy = { ...policy, maxOuterDimensions: dims(n, n, n), maxGrossWeightGrams: n };
    const accepted = success(planRectangularPacking([sku({ dimensions: dims(n, n, n), unitWeightGrams: n - 1 })], [huge], hugePolicy));
    expect(accepted.parcels[0].grossWeightGrams).toBe(BigInt(n));
    expect(planRectangularPacking([sku({ dimensions: dims(n, n, n), unitWeightGrams: n })], [huge], hugePolicy)).toMatchObject({
      ok: false, reason: 'NO_PACKAGE_FITS_ITEM',
    });
  });
});
