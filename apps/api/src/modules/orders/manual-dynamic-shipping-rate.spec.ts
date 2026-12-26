import { describe, expect, it, vi } from 'vitest';
import type { Prisma, ShippingMethod } from '@prisma/client';
import type { CheckoutAddress } from '@iranyaragh/contracts';
import type { PricedCartRow } from './cart-view';
import { calculateDynamicManualRate, dynamicMethodBlocksLegacy, packingInputForVariant, readDynamicShippingConfig } from './manual-dynamic-shipping-rate';

const now = new Date('2026-12-22T00:00:00Z');
const measuredAt = new Date('2026-12-21T00:00:00Z');
const validEnv = {
  SHIPPING_V2_DYNAMIC_ENABLED: 'true', SHIPPING_V2_DYNAMIC_METHOD_CODE: 'standard-manual',
  SHIPPING_V2_ORIGIN_PROVINCE_ID: 'p1', SHIPPING_V2_ORIGIN_CITY_ID: 'c1',
  SHIPPING_V2_COMMERCIAL_POLICY_REVISION: 'policy-v1', SHIPPING_V2_APPROVED_TARIFF_REVISION_IDS: 'tariff-1',
};
const config = readDynamicShippingConfig(validEnv);
const method = { id: 'method-1', code: 'standard-manual', title: 'Manual standard', policyRevision: 'method-v1', isActive: true } as ShippingMethod;
const address = { destination: { version: 5, provinceId: 'p2', cityId: 'c2' }, provinceCode: 'TEH', city: 'test',
  address: 'test', postalCode: '1234567890', recipient: 'test', mobile: '09123456789' } as CheckoutAddress;
const geography = { version: 5, sha256: 'a'.repeat(64), validOrigin: true, validDestination: true };
const variant = { id: 'variant-1', sku: 'sku-1', version: 1, inventoryUnit: 'PIECE', factoryPackUnits: null, cartonUnits: null,
  shippingClass: 'STANDARD', logisticsMeasuredAt: measuredAt, packingMeasuredAt: measuredAt, weightGrams: 250,
  lengthMm: 70, widthMm: 40, heightMm: 30, packingOrientation: 'FIXED', packingStacking: 'SINGLE_LAYER_ONLY',
  packingMixing: 'SAME_GROUP', packingCompatibilityGroup: 'general', isActive: true, status: 'ACTIVE', product: { status: 'ACTIVE' },
  salePrice: 1000n };
const cart = (over: Record<string, unknown> = {}, quantity = 2) => ({ id: 'cart-1', version: 1,
  items: [{ variant: { ...variant, ...over }, quantity }] }) as unknown as PricedCartRow;
const packageRevision = {
  id: 'pkg-id-1', code: 'box', status: 'APPROVED', measuredAt, costRial: 500n, actorId: 'package-author', command: { actorId: 'package-author', costEvidenceReference: 'evidence-1' },
  emptyWeightGrams: 100, innerLengthMm: 200, innerWidthMm: 150, innerHeightMm: 100,
  outerLengthMm: 220, outerWidthMm: 170, outerHeightMm: 120, maxGrossWeightGrams: 2000,
  allowedClasses: ['STANDARD'], protectsFragile: false,
};
const tariff = {
  id: 'tariff-1', status: 'APPROVED', actorId: 'reviewer',
  reviewResult: { decision: 'APPROVED', resultRevisionId: 'tariff-1', sourceRevisionId: 'draft-1', draftRevisionId: 'draft-1',
    draft: { id: 'draft-1', status: 'DRAFT', commandKeyHash: 'c'.repeat(64), commandFingerprint: 'd'.repeat(64), approvalReference: null, actorId: 'author' },
    actorId: 'reviewer', commercialPolicyRevision: 'policy-v1', authorityReference: 'approved-1', reviewEvidenceSha256: 'e'.repeat(64), authorityExpiresAt: new Date('2026-12-23T00:00:00Z') }, approvalReference: 'approved-1', shippingMethodId: method.id, shippingMethodPolicyRevision: method.policyRevision,
  originProvinceId: 'p1', originCityId: 'c1', geographyVersion: 5, geographySnapshotSha256: geography.sha256,
  packageCode: 'box', packageRevisionId: packageRevision.id, packageRevision, allowedClasses: ['STANDARD'],
  startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2027-01-01T00:00:00Z'),
  maxOuterLengthMm: 500, maxOuterWidthMm: 500, maxOuterHeightMm: 500, maxGrossWeightGrams: 2000n,
  minChargeableWeightGrams: 1n, maxChargeableWeightGrams: 3000n, maxQuoteAmountRial: 10000n,
  ratingBasis: 'MAX_ACTUAL_VOLUMETRIC', volumetricDivisorCm3PerKg: 5000, billingRounding: 'CEIL_TO_INCREMENT', billingIncrementGrams: 100,
  zones: [{ code: 'z1', formula: 'TIER_TOTAL', baseRateRial: null, destinations: [{ provinceId: 'p2', cityId: 'c2' }],
    tiers: [{ upperInclusiveGrams: 3000n, rateRial: 2000n }] }],
  charges: [{ key: 'PACKAGING', treatment: 'SEPARATE', amountRial: 500n, approvalReference: 'pkg-approval' }],
};
function db(row: Record<string, unknown> = tariff, geo = geography, latestPackageId = packageRevision.id) {
  const raw = vi.fn().mockResolvedValueOnce([geo]).mockResolvedValueOnce([{ id: row.id }]);
  const findMany = vi.fn().mockResolvedValue([row]);
  const findFirst = vi.fn().mockResolvedValue({ id: latestPackageId });
  const tx = { $queryRaw: raw, shippingTariffRevision: { findMany }, shippingPackageRevision: { findFirst } };
  return { tx: tx as unknown as Prisma.TransactionClient, raw, findMany, findFirst };
}

describe('guarded manual dynamic rate', () => {
  it('is disabled by default; malformed enabled configuration fails closed; only designated method is blocked when enabled', () => {
    expect(readDynamicShippingConfig({})).toEqual({ state: 'OFF' });
    expect(readDynamicShippingConfig({ SHIPPING_V2_DYNAMIC_ENABLED: 'true' })).toEqual({ state: 'INVALID' });
    expect(readDynamicShippingConfig({ ...validEnv, SHIPPING_V2_DYNAMIC_METHOD_CODE: 'pickup' })).toEqual({ state: 'INVALID' });
    expect(dynamicMethodBlocksLegacy({ state: 'OFF' }, method.code)).toBe(false);
    expect(dynamicMethodBlocksLegacy(config, method.code)).toBe(true);
    expect(dynamicMethodBlocksLegacy(config, 'other-fixed')).toBe(false);
    expect(dynamicMethodBlocksLegacy({ state: 'INVALID' }, 'other-fixed')).toBe(true);
  });
  it('does not query storage when disabled or method is not designated', async () => {
    const { tx, raw } = db();
    expect(await calculateDynamicManualRate(tx, { state: 'OFF' }, method, cart(), address, now)).toMatchObject({ ok: false });
    expect(await calculateDynamicManualRate(tx, config, { ...method, code: 'other' }, cart(), address, now)).toMatchObject({ ok: false });
    expect(raw).not.toHaveBeenCalled();
  });
  it('computes exact gross grams, volumetric rounded grams, approved cost and validates latest revisions', async () => {
    const { tx, raw } = db();
    const result = await calculateDynamicManualRate(tx, config, method, cart(), address, now);
    expect(result).toMatchObject({ ok: true, candidate: {
      weight: { actualGrams: 600n, volumetricGrams: 898n, chargeableGrams: 900n },
      rate: { amountRials: 2500n, evidence: { validUntil: tariff.reviewResult.authorityExpiresAt }, breakdown: { carrierRateRials: 2000n } },
      parcel: { tareGrams: 100n, grossWeightGrams: 600n },
      geography: { sha256: geography.sha256 },
    } });
    expect(raw).toHaveBeenCalledTimes(2);
    expect(String(raw.mock.calls[0][0])).toContain('sha256');
    expect(String(raw.mock.calls[1][0])).toContain('DISTINCT ON');
  });
  it.each([{ weightGrams: null }, { weightGrams: 0 }, { lengthMm: null }, { logisticsMeasuredAt: null },
    { packingMeasuredAt: null }, { factoryPackUnits: 5 }, { cartonUnits: 12 }, { inventoryUnit: 'METER' },
    { shippingClass: 'LONG' }, { shippingClass: 'HEAVY' }, { shippingClass: 'FRAGILE' }, { shippingClass: 'RESTRICTED' },
    { packingCompatibilityGroup: null }])('rejects missing/unsupported physical evidence %o before reading tariffs', async over => {
    const { tx, raw } = db();
    expect(packingInputForVariant(cart(over).items[0].variant, 2, now)).toBeNull();
    expect(await calculateDynamicManualRate(tx, config, method, cart(over), address, now)).toEqual({ ok: false, reason: 'UNSUPPORTED_CART' });
    expect(raw).not.toHaveBeenCalled();
  });
  it.each([
    { reviewResult: null }, { reviewResult: { ...tariff.reviewResult, commercialPolicyRevision: 'old' } },
    { reviewResult: { ...tariff.reviewResult, authorityExpiresAt: now } },
    { reviewResult: { ...tariff.reviewResult, actorId: 'author' } },
    { status: 'DRAFT' }, { status: 'RETIRED' }, { approvalReference: null }, { shippingMethodPolicyRevision: 'old-revision' },
    { geographySnapshotSha256: 'b'.repeat(64) }, { geographyVersion: 4 }, { endsAt: now },
    { packageRevision: { ...packageRevision, status: 'DRAFT' } },
    { packageRevision: { ...packageRevision, costRial: null } },
    { packageRevision: { ...packageRevision, command: null } },
    { packageRevision: { ...packageRevision, command: { costEvidenceReference: null } } },
    { charges: [] }, { charges: [{ ...tariff.charges[0], amountRial: 300n }] },
    { maxQuoteAmountRial: 2400n }, { maxGrossWeightGrams: 550n },
    { zones: [{ ...tariff.zones[0], destinations: [{ provinceId: 'p3', cityId: 'c3' }] }] },
  ])('fails closed on stale/unapproved/unprovable tariff %o', async over => {
    const { tx } = db({ ...tariff, ...over });
    expect(await calculateDynamicManualRate(tx, config, method, cart(), address, now)).toEqual({ ok: false, reason: 'UNAVAILABLE' });
  });
  it('detects same-version geography edits and latest package mismatch', async () => {
    let fixture = db(tariff, { ...geography, sha256: 'b'.repeat(64) });
    expect(await calculateDynamicManualRate(fixture.tx, config, method, cart(), address, now)).toMatchObject({ ok: false });
    fixture = db(tariff, geography, 'new-pkg-id');
    expect(await calculateDynamicManualRate(fixture.tx, config, method, cart(), address, now)).toMatchObject({ ok: false });
    fixture = db(tariff, { ...geography, validDestination: false });
    expect(await calculateDynamicManualRate(fixture.tx, config, method, cart(), address, now)).toMatchObject({ ok: false });
    expect(fixture.findMany).not.toHaveBeenCalled();
  });
  it('does not infer a single parcel for quantity that cannot fit, or over-limit catalog', async () => {
    const { tx } = db();
    expect(await calculateDynamicManualRate(tx, config, method, cart({}, 40), address, now)).toMatchObject({ ok: false });
    const fixture = db();
    fixture.raw.mockReset().mockResolvedValueOnce([geography]).mockResolvedValueOnce(Array.from({ length: 65 }, (_, i) => ({ id: 'id-' + i })));
    expect(await calculateDynamicManualRate(fixture.tx, config, method, cart(), address, now)).toEqual({ ok: false, reason: 'SEARCH_LIMIT' });
  });
});
