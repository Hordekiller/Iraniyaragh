/**
 * Pure, default-off planning primitive. This module does not reserve/spend
 * points or change cart prices. A future transactional checkout integration
 * must pass an authoritative ledger balance, outstanding holds and eligible
 * goods subtotal after applicable promotions, not client input.
 */
import { createHash } from 'node:crypto';

const MAX_I64 = 9_223_372_036_854_775_807n;
const BASIS_POINTS = 10_000n;

export type LoyaltyRedemptionPolicy = Readonly<{
  revision: string;
  irrPerPoint: bigint;
  minimumPoints: bigint;
  maximumDiscountIrr: bigint;
  maximumDiscountBps: bigint;
}>;

const revisionPattern = /^[A-Za-z0-9_-]{1,64}$/u;
const boundedPositive = (n: bigint, max = MAX_I64) =>
  typeof n === 'bigint' && n > 0n && n <= max;
const boundedNonNegative = (n: bigint) =>
  typeof n === 'bigint' && n >= 0n && n <= MAX_I64;
function positive(raw: string | undefined, max = MAX_I64): bigint | null {
  if (!raw || !/^[1-9][0-9]{0,18}$/u.test(raw)) return null;
  const value = BigInt(raw);
  return boundedPositive(value, max) ? value : null;
}
function validPolicy(policy: LoyaltyRedemptionPolicy) {
  return typeof policy.revision === 'string' && revisionPattern.test(policy.revision) &&
    boundedPositive(policy.irrPerPoint) && boundedPositive(policy.minimumPoints) &&
    boundedPositive(policy.maximumDiscountIrr) && boundedPositive(policy.maximumDiscountBps, BASIS_POINTS) &&
    policy.minimumPoints * policy.irrPerPoint <= policy.maximumDiscountIrr;
}

/** Canonical v1 approval payload, with decimal strings to preserve exact values. */
export function loyaltyRedemptionTermsDigest(policy: LoyaltyRedemptionPolicy): string | null {
  if (!validPolicy(policy)) return null;
  return createHash('sha256').update(JSON.stringify([
    'loyalty-redemption-v1', policy.revision, policy.irrPerPoint.toString(),
    policy.minimumPoints.toString(), policy.maximumDiscountIrr.toString(),
    policy.maximumDiscountBps.toString(),
  ])).digest('hex');
}

/** Explicit owner-provided terms only; malformed or incomplete policy is unavailable. */
export function loyaltyRedemptionPolicy(env: NodeJS.ProcessEnv = process.env): LoyaltyRedemptionPolicy | null {
  const revision = env.LOYALTY_REDEMPTION_POLICY_REVISION;
  if (env.LOYALTY_REDEMPTION_ENABLED !== 'true' || !revision ||
      env.LOYALTY_REDEMPTION_APPROVED_REVISION !== revision || !revisionPattern.test(revision)) return null;
  const irrPerPoint = positive(env.LOYALTY_REDEMPTION_IRR_PER_POINT);
  const minimumPoints = positive(env.LOYALTY_REDEMPTION_MINIMUM_POINTS);
  const maximumDiscountIrr = positive(env.LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR);
  const maximumDiscountBps = positive(env.LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS, BASIS_POINTS);
  if (irrPerPoint === null || minimumPoints === null || maximumDiscountIrr === null || maximumDiscountBps === null) return null;
  const policy = { revision, irrPerPoint, minimumPoints, maximumDiscountIrr, maximumDiscountBps };
  const digest = loyaltyRedemptionTermsDigest(policy);
  return digest !== null && env.LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256 === digest ? policy : null;
}

export type LoyaltyRedemptionQuote = Readonly<{
  policyRevision: string;
  pointsToReserve: bigint;
  discountIrr: bigint;
  availablePointsAfterReservation: bigint;
}>;

export function quoteLoyaltyRedemption(
  policy: LoyaltyRedemptionPolicy | null,
  input: Readonly<{ ledgerPoints: bigint; heldPoints: bigint; requestedPoints: bigint; eligibleGoodsIrr: bigint }>,
): LoyaltyRedemptionQuote | null {
  if (!policy || !validPolicy(policy)) return null;
  const { ledgerPoints, heldPoints, requestedPoints, eligibleGoodsIrr } = input;
  // Reversal debt or holds exceeding balance are never spendable.
  if (!boundedNonNegative(ledgerPoints) || !boundedNonNegative(heldPoints) ||
      !boundedPositive(requestedPoints) || !boundedNonNegative(eligibleGoodsIrr) ||
      heldPoints > ledgerPoints) return null;
  const available = ledgerPoints - heldPoints;
  if (requestedPoints < policy.minimumPoints || requestedPoints > available) return null;
  // Floor the per-order percent cap. Never round up above the approved maximum.
  const proportionalCap = eligibleGoodsIrr * policy.maximumDiscountBps / BASIS_POINTS;
  const cap = proportionalCap < policy.maximumDiscountIrr ? proportionalCap : policy.maximumDiscountIrr;
  const discountIrr = requestedPoints * policy.irrPerPoint;
  if (discountIrr > cap || discountIrr > eligibleGoodsIrr || discountIrr > MAX_I64) return null;
  return { policyRevision: policy.revision, pointsToReserve: requestedPoints,
    discountIrr, availablePointsAfterReservation: available - requestedPoints };
}
