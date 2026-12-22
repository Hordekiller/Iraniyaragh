/** Pure calculation only; external evidence and payment settlement are prerequisites of the caller. */
export const MAX_DB_IRR = 9_223_372_036_854_775_807n;

export type QuotedChargeKind = 'ESTIMATED' | 'FIXED' | 'FREE' | 'PICKUP';
export type ShippingReconciliationPolicy = Readonly<{
  // The actual policy/revision must be selected by the server, not the client.
  // Only fixed-amount promised shipping discounts are supported by this slice.
  discountTreatment: 'PRESERVE_QUOTED_IRR';
  estimatedIncrease: 'MERCHANT_ABSORBS' | 'CUSTOMER_CONSENT_REVIEW';
  estimatedDecrease: 'REFUND_REVIEW_ONLY';
  maxRecordedAmountRial: bigint;
}>;
export type SettledShippingSnapshot = Readonly<{
  kind: QuotedChargeKind;
  estimatedShippingRial: bigint;
  shippingDiscountRial: bigint;
  // Must come from a verified settled order's immutable discount allocation,
  // never from the client or by treating total promotion discount as shipping.
  customerCollectedShippingRial: bigint;
}>;
export type FinalShippingCostEvidence = Readonly<{
  // Nonoverlapping documented cost components, inclusive of any charges
  // already present in the carrier receipt; no duplicate add-ons.
  carrierRial: bigint;
  packagingRial: bigint;
}>;
export type ReconciliationDisposition =
  | 'NO_CUSTOMER_DIFFERENCE'
  | 'MERCHANT_ABSORBED'
  | 'CUSTOMER_CONSENT_REQUIRED'
  | 'REFUND_REVIEW_ONLY';

function money(value: bigint, cap: bigint, field: string): bigint {
  if (typeof value !== 'bigint' || value < 0n || value > cap) {
    throw new RangeError(`${field} must be a nonnegative integer IRR amount within the configured bound`);
  }
  return value;
}
const nonnegative = (value: bigint): bigint => value > 0n ? value : 0n;

export function calculateShippingReconciliation(
  quote: SettledShippingSnapshot,
  actual: FinalShippingCostEvidence,
  policy: ShippingReconciliationPolicy,
) {
  const cap = money(policy.maxRecordedAmountRial, MAX_DB_IRR, 'maxRecordedAmountRial');
  if (cap === 0n || policy.discountTreatment !== 'PRESERVE_QUOTED_IRR' ||
    !['MERCHANT_ABSORBS', 'CUSTOMER_CONSENT_REVIEW'].includes(policy.estimatedIncrease) ||
    policy.estimatedDecrease !== 'REFUND_REVIEW_ONLY' ||
    !['ESTIMATED', 'FIXED', 'FREE', 'PICKUP'].includes(quote.kind)) {
    throw new RangeError('Unsupported shipping reconciliation policy or quote kind');
  }
  const estimatedShippingRial = money(quote.estimatedShippingRial, cap, 'estimatedShippingRial');
  const shippingDiscountRial = money(quote.shippingDiscountRial, cap, 'shippingDiscountRial');
  const customerCollectedShippingRial = money(quote.customerCollectedShippingRial, cap, 'customerCollectedShippingRial');
  if (shippingDiscountRial > estimatedShippingRial ||
      customerCollectedShippingRial !== estimatedShippingRial - shippingDiscountRial ||
      ((quote.kind === 'FREE' || quote.kind === 'PICKUP') && customerCollectedShippingRial !== 0n)) {
    throw new RangeError('Inconsistent settled shipping allocation or promise');
  }
  const carrierRial = money(actual.carrierRial, cap, 'carrierRial');
  const packagingRial = money(actual.packagingRial, cap, 'packagingRial');
  const actualShippingCostRial = money(carrierRial + packagingRial, cap, 'actualShippingCostRial');
  const grossVarianceRial = actualShippingCostRial - estimatedShippingRial;
  // Preserve a zero customer charge even if the caller labels it ESTIMATED.
  const protectedZero = customerCollectedShippingRial === 0n;
  const repricable = quote.kind === 'ESTIMATED' && !protectedZero;
  const reviewedCustomerShippingRial = repricable
    ? nonnegative(actualShippingCostRial - shippingDiscountRial)
    : customerCollectedShippingRial;
  const differenceForReviewRial = reviewedCustomerShippingRial - customerCollectedShippingRial;
  let disposition: ReconciliationDisposition = 'NO_CUSTOMER_DIFFERENCE';
  let additionalConsentReviewRial = 0n;
  let refundReviewRial = 0n;
  if (differenceForReviewRial > 0n) {
    if (policy.estimatedIncrease === 'CUSTOMER_CONSENT_REVIEW') {
      disposition = 'CUSTOMER_CONSENT_REQUIRED';
      additionalConsentReviewRial = differenceForReviewRial;
    } else {
      disposition = 'MERCHANT_ABSORBED';
    }
  } else if (differenceForReviewRial < 0n) {
    disposition = 'REFUND_REVIEW_ONLY';
    refundReviewRial = -differenceForReviewRial;
  } else if (grossVarianceRial > 0n) {
    disposition = 'MERCHANT_ABSORBED';
  }
  return {
    disposition,
    estimatedShippingRial,
    shippingDiscountRial,
    customerCollectedShippingRial,
    estimatedMerchantFundingRial: shippingDiscountRial,
    carrierRial,
    packagingRial,
    actualShippingCostRial,
    grossVarianceRial,
    merchantFundingBeforeSettlementRial: nonnegative(actualShippingCostRial - customerCollectedShippingRial),
    customerCollectedOverActualCostRial: nonnegative(customerCollectedShippingRial - actualShippingCostRial),
    additionalConsentReviewRial,
    refundReviewRial,
  } as const;
}
