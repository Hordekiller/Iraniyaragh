import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OutboxEffectKind } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { OutboxConsumerService } from './outbox-consumer.service';
import { CustomerSmsDeliveryService } from '../notifications/customer-sms-delivery.service';
import type { SmsSendResult } from '../notifications/sms-provider';
import { FakeSmsProvider } from '../notifications/fake-sms.provider';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../../config/environment';

describe.sequential('OutboxConsumerService database integration', () => {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const customerId = `outbox-customer-${suffix}`;
  const orderId = `outbox-order-${suffix}`;
  const eventId = `outbox-event-${suffix}`;
  const unconfirmedEventId = `outbox-unconfirmed-${suffix}`;
  const failedEventId = `outbox-failed-${suffix}`;
  const paymentId = `outbox-payment-${suffix}`;
  const additionalEvents: string[] = [];
  const dispatchedEventId = `outbox-shipped-${suffix}`;
  const mobile = `+989${(BigInt(`0x${suffix}`) % 1_000_000_000n).toString().padStart(9, '0')}`;
  const prisma = new PrismaService();
  const first = new OutboxConsumerService(prisma);
  const second = new OutboxConsumerService(prisma);

  beforeAll(async () => {
    assertIsolatedTestDatabase({
      databaseUrl: process.env.DATABASE_URL,
      nodeEnvironment: process.env.NODE_ENV,
    });
    await prisma.$connect();
    await prisma.customer.create({ data: { id: customerId, mobile } });
    await prisma.order.create({
      data: {
        id: orderId,
        number: `OUTBOX-${suffix}`,
        customerId,
        status: 'PENDING_PAYMENT',
        subtotal: 100n,
        discount: 0n,
        shipping: 0n,
        grandTotal: 100n,
        addressSnapshot: { test: true },
        shippingMethod: 'STANDARD',
        shippingMethodTitle: 'Standard shipping',
        shippingPolicyRevision: 'test',
        pricePolicyRevision: 'test',
        reservationExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.payment.create({
      data: {
        id: paymentId,
        orderId,
        provider: 'zarinpal',
        amount: 100n,
        status: 'PENDING',
        idempotencyKey: `outbox-payment-key-${suffix}`,
        idempotencyFingerprint: 'f'.repeat(64),
      },
    });
    await prisma.outboxEvent.create({
      data: {
        id: eventId,
        topic: 'ORDER_CREATED',
        aggregateType: 'order',
        aggregateId: orderId,
        payload: {},
        deduplicationKey: `outbox-created:${orderId}`,
      },
    });
    await prisma.outboxEvent.create({
      data: {
        id: unconfirmedEventId,
        topic: 'PAYMENT_VERIFICATION_UNCONFIRMED',
        aggregateType: 'payment',
        aggregateId: paymentId,
        payload: {},
        deduplicationKey: `outbox-unconfirmed:${paymentId}`,
      },
    });
    await prisma.outboxEvent.create({
      data: {
        id: failedEventId,
        topic: 'PAYMENT_VERIFICATION_FAILED',
        aggregateType: 'payment',
        aggregateId: paymentId,
        payload: {},
        deduplicationKey: `outbox-failed:${paymentId}`,
      },
    });
    await prisma.outboxEvent.create({ data: {
      id: dispatchedEventId, topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order',
      aggregateId: orderId, payload: {}, deduplicationKey: `outbox-shipped:${orderId}`,
    } });
  });

  afterAll(async () => {
    await prisma.outboxEffect.deleteMany({ where: { eventId: { in: [eventId, unconfirmedEventId, failedEventId, dispatchedEventId, ...additionalEvents] } } });
    await prisma.outboxEvent.deleteMany({ where: { id: { in: [eventId, unconfirmedEventId, failedEventId, dispatchedEventId, ...additionalEvents] } } });
    await prisma.payment.deleteMany({ where: { id: paymentId } });
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.$disconnect();
  });

  it('projects one effect under concurrent replay and acknowledges only after persistence', async () => {
    await Promise.all([first.consume(eventId), second.consume(eventId)]);
    await first.consume(eventId);
    await expect(prisma.outboxEffect.findMany({ where: { eventId } })).resolves.toMatchObject([
      { kind: OutboxEffectKind.CUSTOMER_ORDER_CREATED, subjectId: orderId, status: 'PENDING' },
    ]);
    const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(event.consumedAt).not.toBeNull();
    expect(event.processingDeadLetteredAt).toBeNull();
  });

  it('closes an open reconciliation effect once the payment settles as failed', async () => {
    await first.consume(unconfirmedEventId);
    await expect(
      prisma.outboxEffect.findUniqueOrThrow({ where: { eventId: unconfirmedEventId } }),
    ).resolves.toMatchObject({ status: 'PENDING' });

    await prisma.payment.update({ where: { id: paymentId }, data: { status: 'FAILED' } });
    await Promise.all([first.consume(failedEventId), second.consume(failedEventId)]);

    await expect(
      prisma.outboxEffect.findMany({
        where: { eventId: { in: [unconfirmedEventId, failedEventId] } },
        orderBy: { eventId: 'asc' },
      }),
    ).resolves.toMatchObject([
      { eventId: failedEventId, status: 'COMPLETED' },
      { eventId: unconfirmedEventId, status: 'COMPLETED' },
    ]);
  });

  it('projects shipment SMS and allows one accepted send under concurrent worker passes', async () => {
    await Promise.all([first.consume(dispatchedEventId), second.consume(dispatchedEventId)]);
    await expect(prisma.outboxEffect.findUniqueOrThrow({ where: { eventId: dispatchedEventId } }))
      .resolves.toMatchObject({ kind: OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED, status: 'PENDING', subjectId: orderId });
    const provider = new FakeSmsProvider();
    const config = { get: () => 123 } as unknown as ConfigService<EnvironmentVariables, true>;
    const workers = [
      new CustomerSmsDeliveryService(prisma, provider, config),
      new CustomerSmsDeliveryService(prisma, provider, config),
    ];
    await Promise.all(workers.map((worker) => worker.dispatchBatch()));
    expect(provider.requests).toHaveLength(1);
    await expect(prisma.outboxEffect.findUniqueOrThrow({ where: { eventId: dispatchedEventId } }))
      .resolves.toMatchObject({ status: 'COMPLETED', attemptCount: 1, providerMessageId: 'fake-message-1' });
  });
  it.each([
    { status: 'accepted', providerMessageId: '42' } as const,
    { status: 'unknown_result' } as const, { status: 'unavailable' } as const,
    { status: 'disabled' } as const,
  ])('persists delivered-shipment $status evidence and prevents restart/replay duplicates', async (result: SmsSendResult) => {
    const id = `outbox-delivered-${randomUUID()}`;
    additionalEvents.push(id);
    await prisma.outboxEvent.create({ data: { id, topic: 'SHIPMENT_DELIVERED', aggregateType: 'order',
      aggregateId: orderId, payload: {}, deduplicationKey: id } });
    await Promise.all([first.consume(id), second.consume(id)]);
    const provider = new FakeSmsProvider(result);
    const config = new ConfigService({ SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: 125 }) as ConfigService<EnvironmentVariables, true>;
    const worker = new CustomerSmsDeliveryService(prisma, provider, config);
    await Promise.all([worker.dispatchBatch(), new CustomerSmsDeliveryService(prisma, provider, config).dispatchBatch()]);
    expect(provider.requests).toEqual([{
      purpose: 'shipment_delivered', destination: mobile, templateId: 125,
      parameters: { Order: `OUTBOX-${suffix}` },
      correlationId: expect.any(String),
    }]);
    const evidence = await prisma.outboxEffect.findUniqueOrThrow({ where: { eventId: id } });
    expect(evidence).toMatchObject({ kind: OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED,
      subjectId: orderId, attemptCount: 1,
      status: result.status === 'accepted' ? 'COMPLETED' : 'FAILED', lastResultCode: result.status,
      providerMessageId: result.status === 'accepted' ? result.providerMessageId : null,
    });
    await new OutboxConsumerService(prisma).consume(id);
    await new CustomerSmsDeliveryService(prisma, provider, config).dispatchBatch();
    expect(provider.requests).toHaveLength(1);
    expect(await prisma.outboxEffect.count({ where: { eventId: id } })).toBe(1);
  });

  it('claims one provider receipt read across replicas and keeps paid/dispatch acceptance evidence immutable', async () => {
    const id = `outbox-receipt-${randomUUID()}`;
    additionalEvents.push(id);
    const dispatchAt = new Date(Date.now() - 180_000);
    await prisma.outboxEvent.create({ data: { id, topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order',
      aggregateId: orderId, payload: {}, deduplicationKey: id } });
    const row = await prisma.outboxEffect.create({ data: { eventId: id,
      kind: 'CUSTOMER_SHIPMENT_DISPATCHED', subjectId: orderId, status: 'COMPLETED', attemptCount: 1,
      lastAttemptAt: dispatchAt, lastResultCode: 'accepted', providerMessageId: '42',
      smsDeliveryState: 'accepted', smsDeliveryNextCheckAt: new Date(0) } });
    await expect(prisma.outboxEffect.update({ where: { id: row.id }, data: { smsDeliveryCheckCount: 9 } })).rejects.toThrow();
    await prisma.smsDeliveryPollLease.update({ where: { id: 'transactional-dlr' }, data: { nextPollAt: new Date(0) } });
    try {
      const provider = { send: vi.fn(), getDeliveryReport: vi.fn(async () => ({ status: 'reported' as const,
        state: 'handset_delivered' as const, sendDateTime: Math.floor(dispatchAt.getTime() / 1000) })) };
      const config = new ConfigService({ SMS_IR_DELIVERY_REPORT_ENABLED: true, SMS_IR_DELIVERY_REPORT_FROM: '2020-01-01T00:00:00.000Z' }) as ConfigService<EnvironmentVariables, true>;
      const workers = [new CustomerSmsDeliveryService(prisma, provider, config), new CustomerSmsDeliveryService(prisma, provider, config)];
      await Promise.all(workers.map(worker => worker.reconcileDeliveryBatch()));
      expect(provider.getDeliveryReport).toHaveBeenCalledExactlyOnceWith('42');
      expect(provider.send).not.toHaveBeenCalled();
      await expect(prisma.outboxEffect.findUniqueOrThrow({ where: { id: row.id } })).resolves.toMatchObject({
        providerMessageId: '42', attemptCount: 1, status: 'COMPLETED', lastResultCode: 'accepted',
        smsDeliveryState: 'handset_delivered', smsDeliveryCheckCount: 1, smsDeliveryNextCheckAt: null,
      });
    } finally {
      await prisma.smsDeliveryPollLease.update({ where: { id: 'transactional-dlr' }, data: { nextPollAt: new Date(0) } });
    }
  });

});
