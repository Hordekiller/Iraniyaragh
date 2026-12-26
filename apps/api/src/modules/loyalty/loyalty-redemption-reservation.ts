import { loyaltyRedemptionTermsDigest, quoteLoyaltyRedemption, type LoyaltyRedemptionPolicy } from './loyalty-redemption-policy';

/**
 * Transactional persistence contract, not a registered service. All arguments
 * except requestedPoints originate from server-verified, locked DB rows.
 * Persist the returned state and deltas atomically using compare-and-set;
 * this function cannot acquire a lock or persist a reservation by itself.
 */
const MAX_I64 = 9_223_372_036_854_775_807n;
const positive = (value: bigint) => typeof value === 'bigint' && value > 0n && value <= MAX_I64;
const digest = (value: string) => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const identifier = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 128 && value.trim() === value;

type ReservationTerms = Readonly<{
  orderId: string;
  customerId: string;
  checkoutFingerprint: string;
  policyRevision: string;
  termsDigest: string;
  irrPerPoint: bigint | null;
  tierPercent?: number | null;
  points: bigint;
  discountIrr: bigint;
  paymentIrr: bigint;
}>;
export type LoyaltyReservation = ReservationTerms & (
  | Readonly<{ state: 'RESERVED' }>
  | Readonly<{ state: 'CONSUMED'; paymentId: string }>
  | Readonly<{ state: 'RELEASED'; releaseReason: 'CANCELLED' | 'EXPIRED' }>
);

export function planLoyaltyReservation(policy: LoyaltyRedemptionPolicy | null, input: Readonly<{
  orderId: string;
  customerId: string;
  checkoutFingerprint: string;
  quotedTermsDigest: string;
  quotedDiscountIrr: bigint;
  ledgerPoints: bigint;
  heldPoints: bigint;
  requestedPoints: bigint;
  eligibleGoodsIrr: bigint;
  payableBeforeLoyaltyIrr: bigint;
  reconciledLedger: boolean;
}>): Readonly<{ reservation: LoyaltyReservation; heldDelta: bigint; ledgerDelta: 0n }> | null {
  if (!policy || input.reconciledLedger !== true || !identifier(input.orderId) ||
      !identifier(input.customerId) || !digest(input.checkoutFingerprint)) return null;
  const termsDigest = loyaltyRedemptionTermsDigest(policy);
  if (!termsDigest || termsDigest !== input.quotedTermsDigest) return null;
  const quote = quoteLoyaltyRedemption(policy, input);
  if (!quote || quote.discountIrr !== input.quotedDiscountIrr ||
      !positive(input.payableBeforeLoyaltyIrr) || input.eligibleGoodsIrr > input.payableBeforeLoyaltyIrr ||
      // No zero-payable order path is currently commissioned.
      quote.discountIrr >= input.payableBeforeLoyaltyIrr) return null;
  return {
    reservation: {
      orderId: input.orderId, customerId: input.customerId,
      checkoutFingerprint: input.checkoutFingerprint, policyRevision: quote.policyRevision,
      termsDigest, irrPerPoint: policy.irrPerPoint, points: quote.pointsToReserve,
      discountIrr: quote.discountIrr, paymentIrr: input.payableBeforeLoyaltyIrr - quote.discountIrr,
      state: 'RESERVED',
    },
    heldDelta: quote.pointsToReserve, ledgerDelta: 0n,
  };
}

type ReservationEvidence = Readonly<{ orderId: string; customerId: string }> & (
  | Readonly<{ kind: 'RELEASE'; orderStatus: 'CANCELLED'; reason: 'CANCELLED' | 'EXPIRED' }>
  | Readonly<{ kind: 'VERIFIED_PAYMENT'; orderStatus: 'PAID' | 'CANCELLED'; paymentStatus: 'PAID';
      paymentId: string; paymentIrr: bigint; gatewayEnvironment: 'live'; referenceId: string; authority: string }>
);

type Transition = Readonly<{
  reservation: LoyaltyReservation;
  effect: 'CONSUME' | 'RELEASE' | 'NOOP' | 'RECONCILE_LATE_PAYMENT';
  heldDelta: bigint;
  ledgerDelta: bigint;
}>;

function validReservation(row: LoyaltyReservation) {
  return identifier(row.orderId) && identifier(row.customerId) && digest(row.checkoutFingerprint) &&
    digest(row.termsDigest) && identifier(row.policyRevision) &&
    positive(row.points) && positive(row.discountIrr) && positive(row.paymentIrr) &&
    (row.irrPerPoint === null
      ? Number.isInteger(row.tierPercent) && row.tierPercent! >= 1 && row.tierPercent! <= 10
      : positive(row.irrPerPoint) && row.points * row.irrPerPoint === row.discountIrr) && row.paymentIrr + row.discountIrr <= MAX_I64 &&
    (row.state === 'RESERVED' ||
      (row.state === 'CONSUMED' && identifier(row.paymentId)) ||
      (row.state === 'RELEASED' && (row.releaseReason === 'CANCELLED' || row.releaseReason === 'EXPIRED')));
}

/**
 * Keep historical approved terms after a policy change. The caller must bind
 * evidence to the exact order/payment DB rows under the existing order lock.
 * A null result is a conflict requiring reconciliation, not permission to
 * invent a ledger movement or suppress a verified gateway payment.
 */
export function applyLoyaltyReservationEvidence(row: LoyaltyReservation, evidence: ReservationEvidence): Transition | null {
  if (!validReservation(row) || evidence.orderId !== row.orderId || evidence.customerId !== row.customerId) return null;
  const noop = (effect: 'NOOP' | 'RECONCILE_LATE_PAYMENT'): Transition =>
    ({ reservation: row, effect, heldDelta: 0n, ledgerDelta: 0n });
  if (evidence.kind === 'RELEASE') {
    if (evidence.orderStatus !== 'CANCELLED' || (evidence.reason !== 'CANCELLED' && evidence.reason !== 'EXPIRED')) return null;
    if (row.state === 'CONSUMED') return null;
    if (row.state === 'RELEASED') return row.releaseReason === evidence.reason ? noop('NOOP') : null;
    return {
      reservation: { ...row, state: 'RELEASED', releaseReason: evidence.reason },
      effect: 'RELEASE', heldDelta: -row.points, ledgerDelta: 0n,
    };
  }
  if (evidence.kind !== 'VERIFIED_PAYMENT' || evidence.gatewayEnvironment !== 'live' ||
      evidence.paymentStatus !== 'PAID' || evidence.paymentIrr !== row.paymentIrr ||
      !identifier(evidence.paymentId) || !identifier(evidence.referenceId) || !identifier(evidence.authority)) return null;
  if (evidence.orderStatus === 'CANCELLED') {
    // Existing cancelled-order settlement records money but consumes nothing.
    return row.state === 'RELEASED' ? noop('RECONCILE_LATE_PAYMENT') : null;
  }
  if (evidence.orderStatus !== 'PAID' || row.state === 'RELEASED') return null;
  if (row.state === 'CONSUMED') return row.paymentId === evidence.paymentId ? noop('NOOP') : null;
  return {
    reservation: { ...row, state: 'CONSUMED', paymentId: evidence.paymentId },
    effect: 'CONSUME', heldDelta: -row.points, ledgerDelta: -row.points,
  };
}
