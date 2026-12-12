import type { Prisma } from '@prisma/client';

type Event = { id: string; topic: string; aggregateId: string };

export class LoyaltyProjector {
  async project(tx: Prisma.TransactionClient, event: Event): Promise<void> {
    if (event.topic !== 'PAYMENT_VERIFIED' && event.topic !== 'PAYMENT_REFUNDED') return;
    const select = {
      id: true, gatewayEnvironment: true, referenceId: true, authority: true, amount: true, refundedAmount: true, status: true,
      order: { select: { customerId: true, customDoorOrder: { select: { id: true } }, createdAt: true } },
    } as const;
    const initial = await tx.payment.findUnique({ where: { id: event.aggregateId }, select });
    if (!initial || initial.gatewayEnvironment !== 'live' || !initial.referenceId || !initial.authority || initial.order.customDoorOrder) return;
    const customerId = initial.order.customerId;
    // Serialize loyalty projections per referred customer, including across distinct payments.
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
    if ((await tx.outboxEvent.findUnique({ where: { id: event.id }, select: { consumedAt: true } }))?.consumedAt) return;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: event.aggregateId }, select });
    if (payment.status !== 'PAID' && payment.status !== 'REFUNDED' && payment.status !== 'PARTIALLY_REFUNDED') return;
    const verified = await tx.outboxEvent.findUnique({
      where: { deduplicationKey: `payment-verified:${payment.id}` },
      select: { topic: true, aggregateType: true, aggregateId: true, createdAt: true },
    });
    if (verified?.topic !== 'PAYMENT_VERIFIED' || verified.aggregateType !== 'payment' || verified.aggregateId !== payment.id) return;

    const [policy, referral, prior] = await Promise.all([
      tx.loyaltyPolicy.findFirst({ where: { effectiveAt: { lte: verified.createdAt } }, orderBy: [{ effectiveAt: 'desc' }, { version: 'desc' }] }),
      tx.loyaltyReferral.findUnique({ where: { customerId }, include: { policy: true } }),
      tx.loyaltyPurchase.findUnique({ where: { paymentId: payment.id } }),
    ]);
    if (!policy?.purchaseUnitIrr && !referral && !prior) return;
    const netPaid = payment.amount - payment.refundedAmount;
    const points = policy?.purchaseUnitIrr ? netPaid / policy.purchaseUnitIrr : 0n;
    const change = points - (prior?.points ?? 0n);
    await tx.loyaltyPurchase.upsert({
      where: { paymentId: payment.id },
      create: { paymentId: payment.id, customerId, paidAt: verified.createdAt, netPaid, points },
      update: { netPaid, points },
    });
    if (change) await tx.loyaltyEntry.create({ data: {
      customerId, eventId: event.id, points: change, kind: change > 0n ? 'PURCHASE' : 'PURCHASE_REVERSAL',
    } });
    if (!referral?.policy.referralBonus || !referral.policy.referralFloorIrr) return;
    const qualifyingPurchase = await tx.loyaltyPurchase.findFirst({
      where: { customerId, paidAt: { gte: referral.attributedAt }, netPaid: { gte: referral.policy.referralFloorIrr },
        payment: { order: { createdAt: { gte: referral.attributedAt } } } },
      select: { paymentId: true },
    });
    const desired = qualifyingPurchase ? referral.policy.referralBonus : 0;
    const referralChange = desired - referral.creditedPoints;
    if (!referralChange) return;
    await tx.loyaltyEntry.create({ data: {
      customerId: referral.inviterId, eventId: event.id, points: BigInt(referralChange), kind: referralChange > 0 ? 'REFERRAL' : 'REFERRAL_REVERSAL',
    } });
    await tx.loyaltyReferral.update({ where: { customerId }, data: { creditedPoints: desired } });
  }
}
