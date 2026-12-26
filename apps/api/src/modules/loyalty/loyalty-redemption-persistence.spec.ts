import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { reserveLoyaltyForOrderIn as reserve, settleLoyaltyForOrderIn as settle } from './loyalty-redemption-persistence';

const digest = createHash('sha256').update(JSON.stringify([
  'loyalty-redemption-v1', 'fixture', '100', '2', '1000', '2000',
])).digest('hex');
const env = {
  LOYALTY_REDEMPTION_ENABLED: 'true', LOYALTY_REDEMPTION_POLICY_REVISION: 'fixture',
  LOYALTY_REDEMPTION_APPROVED_REVISION: 'fixture', LOYALTY_REDEMPTION_IRR_PER_POINT: '100',
  LOYALTY_REDEMPTION_MINIMUM_POINTS: '2', LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: '1000',
  LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: '2000', LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256: digest,
};
const ref = { orderId: 'order', customerId: 'customer' };
const input = { ...ref, checkoutFingerprint: 'a'.repeat(64), quotedTermsDigest: digest,
  quotedDiscountIrr: 1000n, requestedPoints: 10n, eligibleGoodsIrr: 5000n, payableBeforeLoyaltyIrr: 5500n };
const held = { ...input, state: 'RESERVED', policyRevision: 'fixture', termsDigest: digest, irrPerPoint: 100n,
  points: 10n, discountIrr: 1000n, paymentIrr: 4500n };
const balance = { ledger: '15', held: '0', reconciled: true };
const payment = { status: 'PAID', gatewayEnvironment: 'live', authority: 'authority', referenceId: 'reference', amount: 4500n };
const pay = { ...ref, kind: 'VERIFIED_PAYMENT', paymentId: 'payment' } as const;
const release = { ...ref, kind: 'RELEASE', reason: 'EXPIRED' } as const;
function session(status: string, prior: unknown, evidence?: unknown, grandTotal = 4500n, exists = true) {
  const query = vi.fn();
  for (const row of [{ isolation: 'serializable' }, status && { status, grandTotal }, { id: 'customer' }, prior, evidence, { exists }]) {
    query.mockResolvedValueOnce(row ? [row] : []);
  }
  const execute = vi.fn().mockResolvedValue(1);
  return { tx: { $queryRaw: query, $executeRaw: execute } as never, execute };
}
it('rejects missing authority, wrong isolation and unsupported orders', async () => {
  expect(await reserve({} as never, input, {})).toBeNull();
  await expect(reserve({ $queryRaw: async () => [] } as never, input, env)).rejects.toThrow(/Serializable/);
  for (const status of ['', 'PAID']) expect(await reserve(session(status, null).tx, input, env)).toBeNull();
  expect(await settle(session('', null).tx, pay)).toBeNull();
  expect(await settle(session('PAID', null).tx, pay)).toEqual({ effect: 'NO_RESERVATION' });
});
it('persists only reconciled exact terms, and replays only the original hold', async () => {
  const { tx, execute } = session('DRAFT', null, balance);
  const result = await reserve(tx, input, env);
  expect(result).toMatchObject({ state: 'RESERVED', paymentIrr: 4500n });
  expect(execute).toHaveBeenCalledTimes(3);
  const replay = session('PENDING_PAYMENT', held);
  expect(await reserve(replay.tx, input, env)).toEqual(result);
  expect(replay.execute).toHaveBeenCalledOnce();
  for (const change of [{ state: 'RELEASED' }, { customerId: 'other' }, { points: 9n }, { payableBeforeLoyaltyIrr: 6000n }]) {
    expect(await reserve(session('DRAFT', { ...held, ...change }).tx, input, env)).toBeNull();
  }
  for (const proof of [null, { ...balance, reconciled: false }, { ...balance, held: '10' }]) {
    expect(await reserve(session('DRAFT', null, proof).tx, input, env)).toBeNull();
  }
  expect(await reserve(session('DRAFT', null, balance, 4501n).tx, input, env)).toBeNull();
  expect(await reserve(session('DRAFT', null, balance, 4500n, false).tx, input, env)).toBeNull();
});
it('requires verified payment evidence and rejects conflicting terminal states', async () => {
  for (const proof of [null, { status: 'FAILED' }, { ...payment, gatewayEnvironment: 'sandbox' },
    { ...payment, authority: null }, { ...payment, referenceId: null }, { ...payment, amount: 1n }]) {
    expect(await settle(session('PAID', held, proof).tx, pay)).toBeNull();
  }
  expect(await settle(session('DRAFT', held).tx, pay)).toBeNull();
  expect(await settle(session('PAID', held, payment, 1n).tx, pay)).toBeNull();
  expect(await settle(session('PAID', held, payment).tx, pay)).toMatchObject({ effect: 'CONSUME' });
  const terminal = { ...held, state: 'CONSUMED' };
  await expect(settle(session('PAID', terminal).tx, pay)).rejects.toThrow(/Invalid persisted/);
  expect(await settle(session('PAID', { ...terminal, paymentId: pay.paymentId }, payment).tx, pay)).toMatchObject({ effect: 'NOOP' });
});
it('requires recorded cancellation, rejects contention and reconciles late payments', async () => {
  const proof = { exists: true };
  expect(await settle(session('DRAFT', held, proof).tx, release)).toBeNull();
  expect(await settle(session('CANCELLED', held, { exists: false }).tx, release)).toBeNull();
  expect(await settle(session('CANCELLED', held, proof).tx, release)).toMatchObject({ effect: 'RELEASE' });
  const race = session('CANCELLED', held, proof);
  race.execute.mockResolvedValue(0);
  await expect(settle(race.tx, release)).rejects.toThrow(/contention/);
  const released = { ...held, state: 'RELEASED', releaseReason: 'EXPIRED' };
  expect(await settle(session('CANCELLED', released, payment).tx, pay)).toMatchObject({ effect: 'RECONCILE_LATE_PAYMENT' });
});
