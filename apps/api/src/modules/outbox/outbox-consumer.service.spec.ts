import { OutboxEffectKind, OutboxEffectStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { queueReviewInvitation } from '../notifications/review-invitation';
import { OutboxConsumerService } from './outbox-consumer.service';

vi.mock('../notifications/review-invitation', () => ({ queueReviewInvitation: vi.fn() }));

function setup(topic = 'ORDER_CREATED', aggregateType = 'order') {
  const event = {
    id: 'event-1', topic, aggregateType, aggregateId: 'aggregate-1', consumedAt: null as Date | null, createdAt: new Date(),
  };
  const tx = {
    outboxEvent: {
      findUnique: vi.fn(async () => event),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    order: { findUnique: vi.fn(async () => ({ id: 'aggregate-1', number: 'A-1', customer: { userId: 'user-1' } })) },
    user: { findMany: vi.fn(async () => [{ id: 'staff-1' }]) },
    inAppNotification: { createMany: vi.fn(async () => ({ count: 1 })) },
    payment: { findUnique: vi.fn(async () => ({ id: 'aggregate-1', orderId: 'order-1', status: 'PENDING' })) },
    outboxEffect: {
      createMany: vi.fn(async () => ({ count: 1 })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (value: typeof tx) => Promise<void>) => callback(tx)),
    outboxEvent: { updateMany: vi.fn(async () => ({ count: 1 })) },
  };
  const consumer = new OutboxConsumerService(prisma as unknown as PrismaService);
  return { event, tx, prisma, consumer };
}

describe('OutboxConsumerService', () => {
  it('projects in-app notifications in the same transaction, keyed by event id', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFIED', 'payment');
    await consumer.consume('event-1');
    expect(tx.order.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'order-1' } }));
    const rows = tx.inAppNotification.createMany.mock.calls[0]![0].data;
    expect(rows.map((row: { dedupKey: string }) => row.dedupKey)).toEqual(['event-1:CUSTOMER', 'event-1:STAFF']);
  });

  it.each([
    ['ORDER_CREATED', 'order', OutboxEffectKind.CUSTOMER_ORDER_CREATED, 'aggregate-1'],
    ['ORDER_CANCELLED', 'order', OutboxEffectKind.CUSTOMER_ORDER_CANCELLED, 'aggregate-1'],
    ['ORDER_EXPIRED', 'order', OutboxEffectKind.CUSTOMER_ORDER_EXPIRED, 'aggregate-1'],
    ['ORDER_READY_TO_SHIP', 'order', OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP, 'aggregate-1'],
    ['PAYMENT_VERIFIED', 'payment', OutboxEffectKind.CUSTOMER_ORDER_PAID, 'order-1'],
    ['PAYMENT_VERIFICATION_UNCONFIRMED', 'payment', OutboxEffectKind.PAYMENT_RECONCILIATION, 'aggregate-1'],
    ['PAYMENT_VERIFIED_AFTER_CANCELLED', 'payment', OutboxEffectKind.PAYMENT_REFUND_REVIEW, 'aggregate-1'],
    ['PAYMENT_REFUNDED', 'payment', OutboxEffectKind.PAYMENT_REFUND_REVIEW, 'aggregate-1'],
    ['SHIPMENT_DISPATCHED', 'order', OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED, 'aggregate-1'],
    ['SHIPMENT_DELIVERED', 'order', OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED, 'aggregate-1'],
  ])('projects %s into exactly one pending effect', async (topic, aggregateType, kind, subjectId) => {
    const { tx, consumer } = setup(topic, aggregateType);
    await consumer.consume('event-1');
    expect(tx.outboxEffect.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'event-1', kind, subjectId, status: OutboxEffectStatus.PENDING }], skipDuplicates: true,
    });
    expect(tx.outboxEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'event-1', consumedAt: null },
      data: {
        consumedAt: expect.any(Date), processingDeadLetteredAt: null, lastProcessingErrorCode: null,
      },
    });
  });

  it('replays a consumed event without a second effect', async () => {
    const { event, tx, consumer } = setup();
    event.consumedAt = new Date();
    await consumer.consume('event-1');
    expect(tx.outboxEffect.createMany).not.toHaveBeenCalled();
    expect(tx.outboxEvent.updateMany).not.toHaveBeenCalled();
  });

  it('does not leave a resolved ambiguous payment as an open operations effect', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFICATION_UNCONFIRMED', 'payment');
    tx.payment.findUnique.mockResolvedValueOnce({ id: 'aggregate-1', orderId: 'order-1', status: 'PAID' });
    await consumer.consume('event-1');
    expect(tx.outboxEffect.createMany).toHaveBeenCalledWith({
      data: [{
        eventId: 'event-1', kind: OutboxEffectKind.PAYMENT_RECONCILIATION,
        subjectId: 'aggregate-1', status: OutboxEffectStatus.COMPLETED,
      }],
      skipDuplicates: true,
    });
  });

  it('closes a previously pending reconciliation effect when paid evidence is consumed', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFIED', 'payment');
    await consumer.consume('event-1');
    expect(tx.outboxEffect.updateMany).toHaveBeenCalledWith({
      where: {
        kind: OutboxEffectKind.PAYMENT_RECONCILIATION,
        subjectId: 'aggregate-1',
        status: OutboxEffectStatus.PENDING,
      },
      data: { status: OutboxEffectStatus.COMPLETED },
    });
  });

  it('closes an open reconciliation effect when the payment settled as failed', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFICATION_FAILED', 'payment');
    tx.payment.findUnique.mockResolvedValue({ id: 'aggregate-1', orderId: 'order-1', status: 'FAILED' });
    await consumer.consume('event-1');
    expect(tx.outboxEffect.updateMany).toHaveBeenCalledWith({
      where: {
        kind: OutboxEffectKind.PAYMENT_RECONCILIATION,
        subjectId: 'aggregate-1',
        status: OutboxEffectStatus.PENDING,
      },
      data: { status: OutboxEffectStatus.COMPLETED },
    });
    expect(tx.outboxEffect.createMany).toHaveBeenCalledWith({
      data: [{
        eventId: 'event-1', kind: OutboxEffectKind.PAYMENT_RECONCILIATION,
        subjectId: 'aggregate-1', status: OutboxEffectStatus.COMPLETED,
      }],
      skipDuplicates: true,
    });
  });

  it('does not leave an open effect when the payment settled during consumption', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFICATION_UNCONFIRMED', 'payment');
    tx.payment.findUnique
      .mockResolvedValueOnce({ id: 'aggregate-1', orderId: 'order-1', status: 'PENDING' })
      .mockResolvedValueOnce({ id: 'aggregate-1', orderId: 'order-1', status: 'PAID' });
    await consumer.consume('event-1');
    expect(tx.outboxEffect.createMany).toHaveBeenCalledWith({
      data: [{
        eventId: 'event-1', kind: OutboxEffectKind.PAYMENT_RECONCILIATION,
        subjectId: 'aggregate-1', status: OutboxEffectStatus.PENDING,
      }],
      skipDuplicates: true,
    });
    expect(tx.outboxEffect.updateMany).toHaveBeenCalledWith({
      where: { eventId: 'event-1', status: OutboxEffectStatus.PENDING },
      data: { status: OutboxEffectStatus.COMPLETED },
    });
  });

  it('leaves a customer effect pending for a paid order', async () => {
    const { tx, consumer } = setup('PAYMENT_VERIFIED', 'payment');
    await consumer.consume('event-1');
    expect(tx.outboxEffect.createMany).toHaveBeenCalledWith({
      data: [{
        eventId: 'event-1', kind: OutboxEffectKind.CUSTOMER_ORDER_PAID,
        subjectId: 'order-1', status: OutboxEffectStatus.PENDING,
      }],
      skipDuplicates: true,
    });
  });

  it('does not acknowledge unknown or mismatched topics', async () => {
    const unknown = setup('FUTURE_TOPIC');
    await expect(unknown.consumer.consume('event-1')).rejects.toThrow('Unsupported outbox');
    expect(unknown.tx.outboxEffect.createMany).not.toHaveBeenCalled();
    expect(unknown.tx.outboxEvent.updateMany).not.toHaveBeenCalled();

    const mismatched = setup('PAYMENT_VERIFIED', 'order');
    await expect(mismatched.consumer.consume('event-1')).rejects.toThrow('Unsupported outbox');
    expect(mismatched.tx.outboxEffect.createMany).not.toHaveBeenCalled();
  });

  it('does not acknowledge an absent business subject', async () => {
    const { tx, consumer } = setup();
    tx.order.findUnique.mockResolvedValueOnce(null as never);
    await expect(consumer.consume('event-1')).rejects.toThrow('Order subject not found');
    expect(tx.outboxEffect.createMany).not.toHaveBeenCalled();
  });

  it('records only a safe error class and terminal processing state', async () => {
    const { prisma, consumer } = setup();
    await consumer.recordFailure('event-1', new Error('private gateway authority'), true);
    expect(prisma.outboxEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'event-1', consumedAt: null },
      data: {
        lastProcessingErrorCode: 'Error',
        processingDeadLetteredAt: expect.any(Date),
      },
    });
  });
});

it('projects review invitation intent only from a shipment-delivered event in the same transaction', async () => {
  vi.mocked(queueReviewInvitation).mockClear();
  const ready = setup('ORDER_READY_TO_SHIP', 'order');
  await ready.consumer.consume('event-1');
  expect(queueReviewInvitation).not.toHaveBeenCalled();
  const delivered = setup('SHIPMENT_DELIVERED', 'order');
  await delivered.consumer.consume('event-1');
  expect(queueReviewInvitation).toHaveBeenCalledOnce();
  expect(queueReviewInvitation).toHaveBeenCalledWith(delivered.tx, delivered.event.aggregateId, delivered.event.createdAt);
});
