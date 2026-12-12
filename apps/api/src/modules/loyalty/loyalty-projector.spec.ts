import { describe, expect, it, vi } from 'vitest';
import { LoyaltyProjector } from './loyalty-projector';

const paidAt = new Date('2026-12-12T09:00:00Z');
const event = { id: 'settled-1', aggregateId: 'payment', topic: 'PAYMENT_VERIFIED' };
const payment = {
  id: event.aggregateId, gatewayEnvironment: 'live', referenceId: 'reference', authority: 'authority',
  amount: 3400n, refundedAmount: 0n, status: 'PAID',
  order: { customerId: 'buyer', customDoorOrder: null, createdAt: paidAt },
};
const policy = { purchaseUnitIrr: 1000n, referralBonus: 4, referralFloorIrr: 2000n };

function harness() {
  const tx = {
    payment: { findUnique: vi.fn().mockResolvedValue(payment), findUniqueOrThrow: vi.fn().mockResolvedValue(payment) },
    $queryRaw: vi.fn(),
    outboxEvent: { findUnique: vi.fn().mockResolvedValueOnce({ consumedAt: null }).mockResolvedValue({
      topic: event.topic, aggregateType: 'payment', aggregateId: payment.id, createdAt: paidAt,
    }) },
    loyaltyPolicy: { findFirst: vi.fn().mockResolvedValue(policy) },
    loyaltyReferral: { findUnique: vi.fn().mockResolvedValue(null), update: vi.fn() },
    loyaltyPurchase: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn(), findFirst: vi.fn() },
    loyaltyEntry: { create: vi.fn() },
  };
  const projector = new LoyaltyProjector();
  return { tx, run: (input = event) => projector.project(tx as never, input) };
}

describe('loyalty settlement projection', () => {
  it.each([
    null, { ...payment, gatewayEnvironment: 'sandbox' }, { ...payment, referenceId: null }, { ...payment, authority: null },
    { ...payment, order: { ...payment.order, customDoorOrder: { id: 'door' } } },
  ])('ignores evidence outside the verified regular catalog path', async (value) => {
    const { tx, run } = harness();
    tx.payment.findUnique.mockResolvedValue(value);
    await run();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('skips other topics, consumed events and unsettled payments', async () => {
    const { tx, run } = harness();
    await run({ ...event, topic: 'ORDER_CREATED' });
    expect(tx.payment.findUnique).not.toHaveBeenCalled();
    tx.outboxEvent.findUnique.mockReset().mockResolvedValueOnce({ consumedAt: paidAt }).mockResolvedValueOnce({ consumedAt: null });
    await run();
    expect(tx.payment.findUniqueOrThrow).not.toHaveBeenCalled();
    tx.payment.findUniqueOrThrow.mockResolvedValue({ ...payment, status: 'PENDING' });
    await run();
    expect(tx.loyaltyEntry.create).not.toHaveBeenCalled();
  });

  it('rejects invalid settlement evidence and applies no historical defaults', async () => {
    const { tx, run } = harness();
    tx.outboxEvent.findUnique.mockReset().mockResolvedValueOnce(null).mockResolvedValueOnce({ ...event, aggregateType: 'order' })
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ ...event, aggregateType: 'payment', createdAt: paidAt });
    await run();
    expect(tx.loyaltyPolicy.findFirst).not.toHaveBeenCalled();
    tx.loyaltyPolicy.findFirst.mockResolvedValue(null);
    await run();
    expect(tx.loyaltyPurchase.upsert).not.toHaveBeenCalled();
  });

  it('audits an exact award and applies policy at settlement time', async () => {
    const { tx, run } = harness();
    tx.loyaltyReferral.findUnique.mockResolvedValue({ creditedPoints: 0, inviterId: 'inviter', policy, attributedAt: paidAt });
    tx.loyaltyPurchase.findFirst.mockResolvedValue({ paymentId: payment.id });
    await run();
    expect(tx.loyaltyPolicy.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { effectiveAt: { lte: paidAt } } }));
    expect(tx.loyaltyEntry.create.mock.calls.map(([call]) => call.data)).toEqual([
      { customerId: 'buyer', eventId: event.id, points: 3n, kind: 'PURCHASE' },
      { customerId: 'inviter', eventId: event.id, points: 4n, kind: 'REFERRAL' },
    ]);
  });

  it('writes compensating points when a partial refund reduces the purchase below the threshold', async () => {
    const { tx, run } = harness();
    tx.payment.findUniqueOrThrow.mockResolvedValue({ ...payment, status: 'PARTIALLY_REFUNDED', refundedAmount: 1500n });
    tx.loyaltyPurchase.findUnique.mockResolvedValue({ points: 3n });
    tx.loyaltyReferral.findUnique.mockResolvedValue({ creditedPoints: 4, inviterId: 'inviter', policy, attributedAt: paidAt });
    tx.loyaltyPurchase.findFirst.mockResolvedValue(null);
    await run({ ...event, topic: 'PAYMENT_REFUNDED' });
    expect(tx.loyaltyEntry.create.mock.calls.map(([call]) => call.data)).toEqual([
      { customerId: 'buyer', eventId: event.id, points: -2n, kind: 'PURCHASE_REVERSAL' },
      { customerId: 'inviter', eventId: event.id, points: -4n, kind: 'REFERRAL_REVERSAL' },
    ]);
  });
});
