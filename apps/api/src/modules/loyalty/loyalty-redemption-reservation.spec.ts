import { describe, expect, it } from 'vitest';
import { loyaltyRedemptionTermsDigest, type LoyaltyRedemptionPolicy } from './loyalty-redemption-policy';
import { applyLoyaltyReservationEvidence, planLoyaltyReservation } from './loyalty-redemption-reservation';

const policy: LoyaltyRedemptionPolicy = { revision: 'fixture', irrPerPoint: 100n,
  minimumPoints: 2n, maximumDiscountIrr: 1000n, maximumDiscountBps: 2000n };
const input = {
  orderId: 'order', customerId: 'buyer', checkoutFingerprint: 'a'.repeat(64),
  quotedTermsDigest: loyaltyRedemptionTermsDigest(policy)!, quotedDiscountIrr: 1000n,
  ledgerPoints: 20n, heldPoints: 5n, requestedPoints: 10n, eligibleGoodsIrr: 5000n,
  payableBeforeLoyaltyIrr: 5500n, reconciledLedger: true,
};
const held = planLoyaltyReservation(policy, input)!;
const payment = { kind: 'VERIFIED_PAYMENT' as const, orderId: 'order', customerId: 'buyer',
  orderStatus: 'PAID' as const, paymentStatus: 'PAID' as const, paymentId: 'payment',
  paymentIrr: 4500n, gatewayEnvironment: 'live' as const, referenceId: 'reference', authority: 'authority' };
const cancelled = { kind: 'RELEASE' as const, orderId: 'order', customerId: 'buyer',
  orderStatus: 'CANCELLED' as const, reason: 'CANCELLED' as const };

describe('loyalty reservation persistence contract', () => {
  it('holds exact points and binds the immutable checkout financial snapshot', () => {
    expect(held).toEqual({
      reservation: { orderId: 'order', customerId: 'buyer', checkoutFingerprint: 'a'.repeat(64),
        policyRevision: 'fixture', termsDigest: input.quotedTermsDigest, irrPerPoint: 100n,
        points: 10n, discountIrr: 1000n, paymentIrr: 4500n, state: 'RESERVED' },
      heldDelta: 10n, ledgerDelta: 0n,
    });
    expect(planLoyaltyReservation(policy, { ...input, heldPoints: input.heldPoints + held.heldDelta })).toBeNull();
  });
  it('fails closed on unreconciled ledger, changed terms, changed quote, or disabled policy', () => {
    expect(planLoyaltyReservation(policy, { ...input, reconciledLedger: false })).toBeNull();
    expect(planLoyaltyReservation({ ...policy, maximumDiscountBps: 2001n }, input)).toBeNull();
    expect(planLoyaltyReservation(policy, { ...input, quotedDiscountIrr: 999n })).toBeNull();
    expect(planLoyaltyReservation(policy, { ...input, checkoutFingerprint: 'x' })).toBeNull();
    expect(planLoyaltyReservation(null, input)).toBeNull();
  });
  it('requires positive actual payment and rejects inconsistent goods/payable figures', () => {
    expect(planLoyaltyReservation(policy, { ...input, payableBeforeLoyaltyIrr: 4999n })).toBeNull();
    const full = { ...policy, maximumDiscountBps: 10000n };
    expect(planLoyaltyReservation(full, { ...input, quotedTermsDigest: loyaltyRedemptionTermsDigest(full)!,
      eligibleGoodsIrr: 1000n, payableBeforeLoyaltyIrr: 1000n })).toBeNull();
  });
  it('consumes exactly once on verified payment; replay preserves financial history', () => {
    const first = applyLoyaltyReservationEvidence(held.reservation, payment)!;
    expect(first).toMatchObject({ reservation: { state: 'CONSUMED', paymentId: 'payment' },
      effect: 'CONSUME', heldDelta: -10n, ledgerDelta: -10n });
    expect(applyLoyaltyReservationEvidence(first.reservation, payment)).toMatchObject({
      effect: 'NOOP', heldDelta: 0n, ledgerDelta: 0n,
    });
    expect(applyLoyaltyReservationEvidence(first.reservation, { ...payment, paymentId: 'other' })).toBeNull();
    expect(applyLoyaltyReservationEvidence(first.reservation, cancelled)).toBeNull();
  });
  it.each(['CANCELLED', 'EXPIRED'] as const)('releases only the hold on %s', (reason) => {
    const evidence = { ...cancelled, reason };
    const first = applyLoyaltyReservationEvidence(held.reservation, evidence)!;
    expect(first).toMatchObject({ reservation: { state: 'RELEASED', releaseReason: reason },
      effect: 'RELEASE', heldDelta: -10n, ledgerDelta: 0n });
    expect(applyLoyaltyReservationEvidence(first.reservation, evidence)).toMatchObject({
      effect: 'NOOP', heldDelta: 0n, ledgerDelta: 0n,
    });
    expect(applyLoyaltyReservationEvidence(first.reservation, payment)).toBeNull();
    expect(applyLoyaltyReservationEvidence(first.reservation, { ...payment, orderStatus: 'CANCELLED' })).toMatchObject({
      effect: 'RECONCILE_LATE_PAYMENT', heldDelta: 0n, ledgerDelta: 0n,
    });
  });
  it('rejects foreign or inconsistent settlement evidence and malformed persisted arithmetic', () => {
    expect(applyLoyaltyReservationEvidence(held.reservation, { ...payment, customerId: 'foreign' })).toBeNull();
    expect(applyLoyaltyReservationEvidence(held.reservation, { ...payment, orderId: 'foreign' })).toBeNull();
    expect(applyLoyaltyReservationEvidence(held.reservation, { ...payment, paymentIrr: 4499n })).toBeNull();
    expect(applyLoyaltyReservationEvidence(held.reservation, { ...payment, referenceId: '' })).toBeNull();
    expect(applyLoyaltyReservationEvidence(held.reservation, { ...payment, orderStatus: 'CANCELLED' })).toBeNull();
    expect(applyLoyaltyReservationEvidence({ ...held.reservation, discountIrr: 1001n }, payment)).toBeNull();
  });
});

it('checks percentage evidence separately from fixed-rate holds', () => {
  const tier = { ...held.reservation, tierPercent: 10, irrPerPoint: null };
  expect(applyLoyaltyReservationEvidence(tier, payment)?.effect).toBe('CONSUME');
  for (const tierPercent of [undefined, 0, 11]) {
    expect(applyLoyaltyReservationEvidence({ ...tier, tierPercent }, payment)).toBeNull();
  }
});
