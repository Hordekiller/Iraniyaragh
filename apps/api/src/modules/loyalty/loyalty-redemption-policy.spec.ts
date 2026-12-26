import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loyaltyRedemptionPolicy, loyaltyRedemptionTermsDigest, quoteLoyaltyRedemption } from './loyalty-redemption-policy';

const env = {
  LOYALTY_REDEMPTION_ENABLED: 'true',
  LOYALTY_REDEMPTION_POLICY_REVISION: 'fixture-revision',
  LOYALTY_REDEMPTION_APPROVED_REVISION: 'fixture-revision',
  LOYALTY_REDEMPTION_IRR_PER_POINT: '100',
  LOYALTY_REDEMPTION_MINIMUM_POINTS: '2',
  LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: '1000',
  LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '2000',
  LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256: createHash('sha256').update(JSON.stringify([
    'loyalty-redemption-v1', 'fixture-revision', '100', '2', '1000', '2000',
  ])).digest('hex'),
};
const policy = loyaltyRedemptionPolicy(env)!;
const input = { ledgerPoints: 20n, heldPoints: 5n, requestedPoints: 10n, eligibleGoodsIrr: 5000n };
describe('loyalty redemption planning', () => {
  it('is default off and requires every exact approved policy setting', () => {
    expect(loyaltyRedemptionPolicy({})).toBeNull();
    expect(policy).toEqual({ revision: 'fixture-revision', irrPerPoint: 100n,
      minimumPoints: 2n, maximumDiscountIrr: 1000n, maximumDiscountBps: 2000n });
    for (const key of Object.keys(env)) {
      expect(loyaltyRedemptionPolicy({ ...env, [key]: undefined })).toBeNull();
    }
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_APPROVED_REVISION: 'old' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_POLICY_REVISION: 'bad value' })).toBeNull();
  });
  it('requires an exact approval digest when any previously approved term changes', () => {
    expect(loyaltyRedemptionTermsDigest(policy)).toBe(env.LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256);
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_IRR_PER_POINT: '101' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '2001' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_MINIMUM_POINTS: '3' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: '1001' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_POLICY_REVISION: 'v2',
      LOYALTY_REDEMPTION_APPROVED_REVISION: 'v2' })).toBeNull();
  });
  it('rejects invalid and inconsistent financial input without defaults', () => {
    for (const value of ['', '0', '-1', '1.5', '1e3', '+1', ' 100', '9223372036854775808']) {
      expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_IRR_PER_POINT: value })).toBeNull();
    }
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '10001' })).toBeNull();
    expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_MINIMUM_POINTS: '11' })).toBeNull();
  });
  it('returns exact integer IRR and deducts existing holds before quoting', () => {
    expect(quoteLoyaltyRedemption(policy, input)).toEqual({
      policyRevision: 'fixture-revision', pointsToReserve: 10n, discountIrr: 1000n,
      availablePointsAfterReservation: 5n,
    });
    expect(quoteLoyaltyRedemption(policy, { ...input, heldPoints: 11n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, requestedPoints: 1n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, ledgerPoints: -1n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, heldPoints: 21n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, heldPoints: -1n })).toBeNull();
    expect(quoteLoyaltyRedemption(null, input)).toBeNull();
  });
  it('floors the proportional cap and never exceeds absolute cap or goods subtotal', () => {
    expect(quoteLoyaltyRedemption(policy, { ...input, eligibleGoodsIrr: 4999n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, requestedPoints: 11n, eligibleGoodsIrr: 100000n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, eligibleGoodsIrr: 0n })).toBeNull();
    expect(quoteLoyaltyRedemption(policy, { ...input, eligibleGoodsIrr: -1n })).toBeNull();
  });
  it('rejects malformed policy identifiers and non-bigint inputs', () => {
    for (const revision of ['', 'bad value', 'a'.repeat(65), 'valid\n', 'فارسی']) {
      expect(loyaltyRedemptionPolicy({ ...env, LOYALTY_REDEMPTION_POLICY_REVISION: revision,
        LOYALTY_REDEMPTION_APPROVED_REVISION: revision })).toBeNull();
      expect(quoteLoyaltyRedemption({ ...policy, revision }, input)).toBeNull();
    }
    for (const value of [10, '10', 1.5, null]) {
      expect(quoteLoyaltyRedemption(policy, { ...input, requestedPoints: value as unknown as bigint })).toBeNull();
    }
    expect(quoteLoyaltyRedemption(policy, { ...input, ledgerPoints: 10n, heldPoints: 0n }))
      .toMatchObject({ availablePointsAfterReservation: 0n });
  });
  it('fails closed for integer overflow and direct malformed policy', () => {
    const max = 9223372036854775807n;
    const huge = { ...policy, irrPerPoint: max, minimumPoints: 1n, maximumDiscountIrr: max, maximumDiscountBps: 10000n };
    expect(quoteLoyaltyRedemption(huge, { ledgerPoints: max, heldPoints: 0n, requestedPoints: 1n, eligibleGoodsIrr: max }))
      .toMatchObject({ discountIrr: max, pointsToReserve: 1n });
    expect(quoteLoyaltyRedemption(huge, { ledgerPoints: max, heldPoints: 0n, requestedPoints: 2n, eligibleGoodsIrr: max })).toBeNull();
    expect(quoteLoyaltyRedemption(huge, { ledgerPoints: max + 1n, heldPoints: 0n, requestedPoints: 1n, eligibleGoodsIrr: max })).toBeNull();
    expect(quoteLoyaltyRedemption({ ...policy, maximumDiscountBps: 10001n }, input)).toBeNull();
  });
});
