import { describe, expect, it } from 'vitest';
import { calculateShippingObservationMetrics, calculateShippingReconciliation, MAX_DB_IRR, type ShippingReconciliationPolicy, type SettledShippingSnapshot } from './shipping-cost-reconciliation';

const policy: ShippingReconciliationPolicy = {
  discountTreatment: 'PRESERVE_QUOTED_IRR', estimatedIncrease: 'CUSTOMER_CONSENT_REVIEW',
  estimatedDecrease: 'REFUND_REVIEW_ONLY', maxRecordedAmountRial: 10_000_000_000n,
};
const base: SettledShippingSnapshot = {
  kind: 'ESTIMATED', estimatedShippingRial: 100n, shippingDiscountRial: 30n,
  customerCollectedShippingRial: 70n,
};
const evaluate = (cost: bigint, quote = base, override = policy) =>
  calculateShippingReconciliation(quote, { carrierRial: cost, packagingRial: 0n }, override);
describe('settled shipping reconciliation (proposals only)', () => {
  it('records gross actual cost and allocates funding independently', () => {
    expect(calculateShippingReconciliation(base, { carrierRial: 90n, packagingRial: 10n }, policy)).toMatchObject({
      disposition: 'NO_CUSTOMER_DIFFERENCE', estimatedShippingRial: 100n, grossVarianceRial: 0n,
      actualShippingCostRial: 100n, customerCollectedShippingRial: 70n, shippingDiscountRial: 30n,
      estimatedMerchantFundingRial: 30n, merchantFundingBeforeSettlementRial: 30n,
      additionalConsentReviewRial: 0n, refundReviewRial: 0n,
    });
  });
  it('requires explicit consent before any proposed upward adjustment', () => {
    expect(evaluate(140n)).toMatchObject({ disposition: 'CUSTOMER_CONSENT_REQUIRED', grossVarianceRial: 40n,
      additionalConsentReviewRial: 40n, merchantFundingBeforeSettlementRial: 70n, refundReviewRial: 0n });
  });
  it('honors an explicit merchant-absorbs policy with no additional proposal', () => {
    expect(evaluate(140n, base, { ...policy, estimatedIncrease: 'MERCHANT_ABSORBS' })).toMatchObject({
      disposition: 'MERCHANT_ABSORBED', additionalConsentReviewRial: 0n, merchantFundingBeforeSettlementRial: 70n,
    });
  });
  it('preserves the promised discount in lower-cost review even if actual exceeds amount collected', () => {
    expect(evaluate(80n)).toMatchObject({ disposition: 'REFUND_REVIEW_ONLY', refundReviewRial: 20n,
      merchantFundingBeforeSettlementRial: 10n, customerCollectedOverActualCostRial: 0n });
  });
  it('caps refund proposal at verified shipping amount collected', () => {
    expect(evaluate(0n)).toMatchObject({ refundReviewRial: 70n, customerCollectedOverActualCostRial: 70n });
  });
  it.each(['FREE', 'ESTIMATED'] as const)('protects zero customer charge (%s) even when final cost rises', kind => {
    expect(evaluate(160n, { ...base, kind, shippingDiscountRial: 100n, customerCollectedShippingRial: 0n })).toMatchObject({
      disposition: 'MERCHANT_ABSORBED', additionalConsentReviewRial: 0n, refundReviewRial: 0n,
      merchantFundingBeforeSettlementRial: 160n,
    });
  });
  it('preserves fixed charge without reopening the order', () => {
    expect(evaluate(140n, { ...base, kind: 'FIXED' })).toMatchObject({ disposition: 'MERCHANT_ABSORBED', additionalConsentReviewRial: 0n });
    expect(evaluate(20n, { ...base, kind: 'FIXED' })).toMatchObject({ disposition: 'NO_CUSTOMER_DIFFERENCE', refundReviewRial: 0n });
  });
  it('pickup has no additional customer charge even with internal cost', () => {
    expect(evaluate(10n, { kind: 'PICKUP', estimatedShippingRial: 0n, shippingDiscountRial: 0n, customerCollectedShippingRial: 0n })).toMatchObject({
      disposition: 'MERCHANT_ABSORBED', additionalConsentReviewRial: 0n,
    });
  });
  it('rejects inconsistent historical allocation instead of using total promo discount', () => {
    expect(() => evaluate(120n, { ...base, customerCollectedShippingRial: 69n })).toThrow(RangeError);
    expect(() => evaluate(120n, { ...base, shippingDiscountRial: 101n, customerCollectedShippingRial: 0n })).toThrow(RangeError);
    expect(() => evaluate(120n, { ...base, kind: 'FREE' })).toThrow(RangeError);
  });
  it('rejects negative values and non-bigint caller data', () => {
    expect(() => evaluate(-1n)).toThrow(RangeError);
    expect(() => evaluate(1 as unknown as bigint)).toThrow(RangeError);
  });
  it('rejects absent or unsupported policy and out-of-range database values', () => {
    expect(() => evaluate(1n, base, { ...policy, estimatedIncrease: 'AUTO_CHARGE' as never })).toThrow(RangeError);
    expect(() => evaluate(1n, base, { ...policy, maxRecordedAmountRial: MAX_DB_IRR + 1n })).toThrow(RangeError);
    expect(() => evaluate(policy.maxRecordedAmountRial + 1n)).toThrow(RangeError);
  });
  it('validates summed components before storage', () => {
    expect(() => calculateShippingReconciliation(base, { carrierRial: MAX_DB_IRR, packagingRial: 1n }, { ...policy, maxRecordedAmountRial: MAX_DB_IRR })).toThrow(RangeError);
  });
  it('does not coerce large exact valid integers into floating-point arithmetic', () => {
    const result = evaluate(MAX_DB_IRR, base, { ...policy, maxRecordedAmountRial: MAX_DB_IRR });
    expect(result.grossVarianceRial).toBe(MAX_DB_IRR - 100n);
    expect(result.additionalConsentReviewRial).toBe(MAX_DB_IRR - 100n);
  });
});

describe('policy-independent shipping expense observation', () => {
  const observed = (cost: bigint, quote = base, cap = policy.maxRecordedAmountRial) =>
    calculateShippingObservationMetrics(quote, { carrierRial: cost, packagingRial: 0n }, cap);
  it('records gross actual expense, original paid shipping and discount independently', () => {
    expect(calculateShippingObservationMetrics(base, {carrierRial: 100n, packagingRial: 20n}, 1000n)).toEqual({
      estimatedShippingRial:100n,shippingDiscountRial:30n,customerCollectedShippingRial:70n,estimatedMerchantFundingRial:30n,
      carrierRial:100n,packagingRial:20n,actualShippingCostRial:120n,grossVarianceRial:20n,
      merchantFundingBeforeSettlementRial:50n,customerCollectedOverActualCostRial:0n,
    });
  });
  it('observed overcollection versus expense does not create an adjustment or entitlement', () => {
    const metrics=observed(50n);
    expect(metrics).toMatchObject({grossVarianceRial:-50n,merchantFundingBeforeSettlementRial:0n,customerCollectedOverActualCostRial:20n});
    expect(metrics).not.toHaveProperty('refundReviewRial');expect(metrics).not.toHaveProperty('additionalConsentReviewRial');expect(metrics).not.toHaveProperty('disposition');
  });
  it('zero collected shipping preserves all actual expense as merchant funding', () => {
    expect(observed(160n,{...base,shippingDiscountRial:100n,customerCollectedShippingRial:0n})).toMatchObject({merchantFundingBeforeSettlementRial:160n,customerCollectedOverActualCostRial:0n});
  });
  it('preserves explicit documented zero cost as numeric zero only', () => {
    expect(observed(0n)).toMatchObject({actualShippingCostRial:0n,grossVarianceRial:-100n,customerCollectedOverActualCostRial:70n});
  });
  it.each([0n,-1n,MAX_DB_IRR+1n])('rejects invalid explicit cap %s',cap=>expect(()=>observed(1n,base,cap)).toThrow(RangeError));
  it('refuses missing or inconsistent allocation and negative components',()=>{
    expect(()=>observed(120n,{...base,shippingDiscountRial:undefined as never})).toThrow(RangeError);
    expect(()=>observed(120n,{...base,customerCollectedShippingRial:69n})).toThrow(RangeError);
    expect(()=>observed(-1n)).toThrow(RangeError);
  });
  it('checks component sum against business bound even when each fits',()=>{
    expect(()=>calculateShippingObservationMetrics(base,{carrierRial:90n,packagingRial:20n},100n)).toThrow(RangeError);
  });
  it('uses exact signed BigInt variance at the database bound',()=>{
    expect(observed(MAX_DB_IRR,base,MAX_DB_IRR).grossVarianceRial).toBe(MAX_DB_IRR-100n);
    expect(calculateShippingObservationMetrics({...base,estimatedShippingRial:MAX_DB_IRR,shippingDiscountRial:MAX_DB_IRR,customerCollectedShippingRial:0n},{carrierRial:0n,packagingRial:0n},MAX_DB_IRR).grossVarianceRial).toBe(-MAX_DB_IRR);
  });
});
