import { ConfigService } from '@nestjs/config';
import { OutboxEffectKind, OutboxEffectStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { FakeSmsProvider } from './fake-sms.provider';
import type { SmsSendResult } from './sms-provider';
import { CustomerSmsDeliveryService } from './customer-sms-delivery.service';

function setup(
  result: SmsSendResult = { status: 'accepted', providerMessageId: '42' },
  kind: OutboxEffectKind = OutboxEffectKind.CUSTOMER_ORDER_PAID,
) {
  const effect = {
    id: 'effect-1', eventId: 'event-1', kind,
    subjectId: 'order-1', status: OutboxEffectStatus.PENDING,
    attemptCount: 0, nextAttemptAt: new Date(0), lastResultCode: null as string | null,
    providerMessageId: null as string | null,
  };
  const prisma = {
    outboxEffect: {
      findMany: vi.fn(async () => effect.status === OutboxEffectStatus.PENDING && effect.nextAttemptAt <= new Date()
        ? [{ id: effect.id, eventId: effect.eventId, kind: effect.kind, subjectId: effect.subjectId, attemptCount: effect.attemptCount }]
        : []),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; status: OutboxEffectStatus; attemptCount: number }; data: Record<string, unknown> }) => {
        if (where.id !== effect.id || where.status !== effect.status || where.attemptCount !== effect.attemptCount) return { count: 0 };
        // Prisma ignores undefined fields; preserve NULL delivery evidence.
        Object.assign(effect, Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)));
        return { count: 1 };
      }),
    },
    outboxEvent: { findUnique: vi.fn(async () => ({ topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order', aggregateId: 'order-1', payload: { shipmentId: 'shipment-1' } as { shipmentId?: string; fulfillmentId?: string; trackingDeferred?: boolean }, createdAt: new Date('2020-01-02T00:00:00.000Z') })) },
    shipment: { findUnique: vi.fn(async () => ({ trackingCode: '0012345678901234567890123' })) },
    payment: { findMany: vi.fn(async () => [{ id: 'payment-1' }]) },
    order: { findUnique: vi.fn(async () => ({ number: 'IRY-123456789-ABCDEF', status: 'PAID', fulfillment: { id: 'fulfillment-1', status: 'READY_TO_SHIP' }, customer: { mobile: '+989121234567' } })) },
  };
  const provider = new FakeSmsProvider(result);
  const config = { get: vi.fn((key: string) => ({ SMS_IR_ORDER_PAID_TEMPLATE_ID: 123, SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 124, SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: 125 } as Record<string, number | boolean>)[key]) };
  const service = new CustomerSmsDeliveryService(
    prisma as unknown as PrismaService, provider, config as unknown as ConfigService,
  );
  return { effect, prisma, provider, config, service };
}

describe('CustomerSmsDeliveryService', () => {
  it('accepts one paid-order SMS with no customer PII in result evidence', async () => {
    const { service, effect, provider } = setup();
    expect(await service.dispatchBatch()).toEqual({ claimed: 1, accepted: 1, pending: 0, failed: 0 });
    expect(provider.requests).toEqual([{
      purpose: 'order_paid', destination: '+989121234567', templateId: 123,
      parameters: { Order: 'IRY-123456789-ABCDEF' }, correlationId: 'effect-1',
    }]);
    expect(effect).toMatchObject({ status: OutboxEffectStatus.COMPLETED, attemptCount: 1, providerMessageId: '42', lastResultCode: 'accepted' });
    expect(await service.dispatchBatch()).toMatchObject({ claimed: 0 });
  });

  it.each([
    [{ status: 'unknown_result' } as const, 'unknown_result'],
    [{ status: 'unavailable' } as const, 'unavailable'],
    [{ status: 'rejected', reason: 'template' } as const, 'rejected_template'],
  ])('never automatically resends an ambiguous or rejected result', async (result, code) => {
    const { service, effect, provider } = setup(result);
    expect(await service.dispatchBatch()).toMatchObject({ claimed: 1, failed: 1 });
    expect(effect).toMatchObject({ status: OutboxEffectStatus.FAILED, attemptCount: 1, lastResultCode: code });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it('retries explicit rate limiting with bounded delay and a stable correlation ID', async () => {
    const { service, effect, provider } = setup({ status: 'rate_limited' });
    expect(await service.dispatchBatch()).toMatchObject({ claimed: 1, pending: 1 });
    expect(effect).toMatchObject({ status: OutboxEffectStatus.PENDING, attemptCount: 1, lastResultCode: 'rate_limited' });
    expect(effect.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it('stops a throttled batch before claiming any more effects and defers the worker', async () => {
    const { service, effect, provider, prisma } = setup({ status: 'rate_limited' });
    prisma.outboxEffect.findMany.mockResolvedValueOnce([
      { id: effect.id, eventId: effect.eventId, kind: effect.kind, subjectId: effect.subjectId, attemptCount: 0 },
      { id: 'effect-2', eventId: 'event-2', kind: effect.kind, subjectId: 'order-2', attemptCount: 0 },
    ]);
    expect(await service.dispatchBatch()).toEqual({ claimed: 1, accepted: 0, pending: 1, failed: 0 });
    expect(prisma.outboxEffect.updateMany.mock.calls.every(([arg]) => arg.where.id === effect.id)).toBe(true);
    expect(await service.dispatchBatch()).toEqual({ claimed: 0, accepted: 0, pending: 0, failed: 0 });
    expect(prisma.outboxEffect.findMany).toHaveBeenCalledTimes(1);
    expect(provider.requests).toHaveLength(1);
  });

  it.each([
    [OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED, 'shipment_dispatched'],
    [OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED, 'shipment_delivered'],
  ] as const)('uses a separate configured template for %s', async (kind, purpose) => {
    const { service, provider, config } = setup({ status: 'accepted', providerMessageId: '42' }, kind);
    await service.dispatchBatch();
    expect(provider.requests[0]).toMatchObject({ purpose, templateId: kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED ? 124 : 125 });
    expect(config.get).toHaveBeenCalledWith(
      kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED
        ? 'SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID' : 'SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID',
      { infer: true },
    );
  });

  it('treats a thrown provider error as uncertain and does not retry', async () => {
    const { service, effect, provider } = setup();
    provider.send = vi.fn().mockRejectedValue(new Error('private response'));
    await service.dispatchBatch();
    expect(effect).toMatchObject({ status: OutboxEffectStatus.FAILED, lastResultCode: 'unknown_result' });
    await service.dispatchBatch();
    expect(provider.send).toHaveBeenCalledTimes(1);
  });

  it('stops after the eighth explicit rate limit', async () => {
    const { service, effect } = setup({ status: 'rate_limited' });
    effect.attemptCount = 7;
    expect(await service.dispatchBatch()).toMatchObject({ claimed: 1, failed: 1 });
    expect(effect).toMatchObject({ status: OutboxEffectStatus.FAILED, attemptCount: 8, lastResultCode: 'rate_limited' });
  });

  it('does not send after losing the atomic claim', async () => {
    const { service, prisma, provider } = setup();
    prisma.outboxEffect.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await service.dispatchBatch()).toMatchObject({ claimed: 0 });
    expect(provider.requests).toHaveLength(0);
  });

  it('fails closed when the template is missing', async () => {
    const { service, effect, provider, config } = setup();
    config.get.mockReturnValue(undefined);
    expect(await service.dispatchBatch()).toMatchObject({ failed: 1 });
    expect(effect.status).toBe(OutboxEffectStatus.FAILED);
    expect(provider.requests).toHaveLength(0);
  });
  it('never records disabled delivery success or retries it', async () => {
    const { service, effect, provider } = setup({ status: 'disabled' });
    expect(await service.dispatchBatch()).toMatchObject({ accepted: 0, failed: 1 });
    expect(effect).toMatchObject({ status: OutboxEffectStatus.FAILED, providerMessageId: null, lastResultCode: 'disabled' });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it('restart never reclaims a pre-dispatch uncertain claim', async () => {
    const { effect, prisma, provider, config } = setup();
    effect.status = OutboxEffectStatus.FAILED;
    effect.lastResultCode = 'CLAIMED_UNCERTAIN';
    const restarted = new CustomerSmsDeliveryService(prisma as unknown as PrismaService, provider,
      config as unknown as ConfigService);
    expect(await restarted.dispatchBatch()).toMatchObject({ claimed: 0, accepted: 0 });
    expect(provider.requests).toHaveLength(0);
  });

});

describe('Customer SMS dynamic template configuration', () => {
  it.each([
    [OutboxEffectKind.CUSTOMER_ORDER_PAID, 'order_paid'],
    [OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED, 'shipment_dispatched'],
    [OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED, 'shipment_delivered'],
  ] as const)('resolves the currently stored template for %s', async (kind, purpose) => {
    const { prisma, provider, config } = setup(undefined, kind);
    const resolve = vi.fn().mockResolvedValue(901);
    const service = new CustomerSmsDeliveryService(prisma as unknown as PrismaService, provider, config as unknown as ConfigService, { resolve });
    await service.dispatchBatch();
    expect(resolve).toHaveBeenCalledWith(purpose);
    expect(provider.requests[0]?.templateId).toBe(901);
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED) {
      expect(config.get).toHaveBeenCalledWith('SMS_IR_SHIPMENT_TRACKING_ENABLED', { infer: true });
    }
    expect(config.get).toHaveBeenCalledWith('SMS_IR_ORDER_STATUS_ENABLED', { infer: true });
  });
});

describe('Optional dispatch tracking template', () => {
  function tracking(result: SmsSendResult = { status: 'accepted', providerMessageId: '42' }) {
    const fixture = setup(result, OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED);
    fixture.config.get.mockImplementation((key) => ({
      SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 124,
      SMS_IR_SHIPMENT_TRACKING_ENABLED: true,
      SMS_IR_SHIPMENT_TRACKING_FROM: "2020-01-01T00:00:00.000Z",
      SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 126,
    } as Record<string, boolean | number | string>)[key]);
    return fixture;
  }
  it('uses one approved tracking template with the complete carrier identifier and durable selection', async () => {
    const { service, effect, prisma, provider } = tracking();
    await service.dispatchBatch();
    expect(prisma.shipment.findUnique).toHaveBeenCalledWith({ where: { id: 'shipment-1', orderId: 'order-1' }, select: { trackingCode: true } });
    expect(provider.requests).toEqual([{ purpose: 'shipment_tracking', templateId: 126,
      destination: '+989121234567', parameters: { Order: 'IRY-123456789-ABCDEF', Tracking: '0012345678901234567890123' },
      correlationId: 'effect-1' }]);
    expect(effect).toMatchObject({ status: OutboxEffectStatus.COMPLETED, providerMessageId: '42',
      smsTemplateId: 126n, smsTemplatePurpose: 'shipment_tracking' });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it.each(['x'.repeat(26), 'tracking code', 'https://example.invalid', 'X-'])('falls back to the original approved dispatch before calling provider for unsupported code %s', async trackingCode => {
    const { service, prisma, provider } = tracking();
    prisma.shipment.findUnique.mockResolvedValue({ trackingCode });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toMatchObject({ purpose: 'shipment_dispatched', templateId: 124,
      parameters: { Order: 'IRY-123456789-ABCDEF' } });
    expect(provider.requests[0]?.parameters).not.toHaveProperty('Tracking');
  });

  it('does not include new tracking on the earlier deferred dispatch event', async () => {
    const { service, prisma, provider } = tracking();
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order', aggregateId: 'order-1',
      payload: { shipmentId: 'shipment-1', trackingDeferred: true }, createdAt: new Date('2020-01-02T00:00:00.000Z') });
    await service.dispatchBatch();
    expect(prisma.shipment.findUnique).not.toHaveBeenCalled();
    expect(provider.requests[0]?.purpose).toBe('shipment_dispatched');
  });
  it('registers later tracking once without dispatch fallback or truncation', async () => {
    const { service, prisma, provider, config } = setup(undefined, OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED);
    config.get.mockImplementation((key) => ({
      SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 124, SMS_IR_SHIPMENT_TRACKING_ENABLED: true,
      SMS_IR_SHIPMENT_TRACKING_FROM: '2020-01-01T00:00:00.000Z', SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 126,
    } as Record<string, boolean | number | string>)[key]);
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'SHIPMENT_TRACKING_REGISTERED', aggregateType: 'order', aggregateId: 'order-1',
      payload: { shipmentId: 'shipment-1' }, createdAt: new Date('2020-01-02T00:00:00.000Z') });
    prisma.order.findUnique.mockResolvedValue({ number: 'IRY-123456789-ABCDEF', status: 'PAID', fulfillment: { id: 'fulfillment-1', status: 'SHIPPED' },
      customer: { mobile: '+989121234567' } });
    await service.dispatchBatch();
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toMatchObject({ purpose: 'shipment_tracking', templateId: 126, parameters: { Tracking: '0012345678901234567890123' } });
  });

  it('keeps historical pending dispatch events on the original template', async () => {
    const { service, prisma, provider } = tracking();
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order', aggregateId: 'order-1', payload: { shipmentId: 'shipment-1' }, createdAt: new Date(0) });
    await service.dispatchBatch();
    expect(prisma.shipment.findUnique).not.toHaveBeenCalled();
    expect(provider.requests[0]?.purpose).toBe('shipment_dispatched');
  });

  it('cannot include an unrelated shipment or missing owner evidence', async () => {
    const { service, prisma, provider } = tracking();
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'SHIPMENT_DISPATCHED', aggregateType: 'order', aggregateId: 'order-other', payload: { shipmentId: 'shipment-1' }, createdAt: new Date('2020-01-02T00:00:00.000Z') });
    await service.dispatchBatch();
    expect(prisma.shipment.findUnique).not.toHaveBeenCalled();
    expect(provider.requests[0]?.purpose).toBe('shipment_dispatched');
  });

  it('does not consult the tracking shipment when there is no optional configured template', async () => {
    const { service, prisma, provider, config } = tracking();
    config.get.mockImplementation((key) => ({ SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 124, SMS_IR_SHIPMENT_TRACKING_ENABLED: true, SMS_IR_SHIPMENT_TRACKING_FROM: "2020-01-01T00:00:00.000Z" } as Record<string, boolean | number | string>)[key]);
    await service.dispatchBatch();
    expect(prisma.shipment.findUnique).not.toHaveBeenCalled();
    expect(provider.requests[0]?.purpose).toBe('shipment_dispatched');
  });

  it.each([{ status: 'unknown_result' } as const, { status: 'rejected', reason: 'template' } as const])('never follows an attempted tracking send with a legacy SMS (%j)', async result => {
    const { service, provider, effect } = tracking(result);
    await service.dispatchBatch();
    expect(effect.status).toBe(OutboxEffectStatus.FAILED);
    expect(effect).toMatchObject({ smsTemplateId: 126n, smsTemplatePurpose: 'shipment_tracking' });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it('never calls the provider if it cannot record the template evidence', async () => {
    const { service, provider, prisma } = tracking();
    prisma.outboxEffect.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
  });
});


describe('Additional optional order status SMS', () => {
  const statusKinds = [
    [OutboxEffectKind.CUSTOMER_ORDER_CANCELLED, 'ORDER_CANCELLED', 'order_cancelled', 201],
    [OutboxEffectKind.CUSTOMER_ORDER_EXPIRED, 'ORDER_EXPIRED', 'order_expired', 202],
    [OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP, 'ORDER_READY_TO_SHIP', 'order_ready', 203],
  ] as const;
  function statusFixture(kind: typeof statusKinds[number][0], topic: string) {
    const fixture = setup(undefined, kind);
    fixture.config.get.mockImplementation((key) => ({
      SMS_IR_ORDER_STATUS_ENABLED: true,
      SMS_IR_ORDER_STATUS_FROM: '2020-01-01T00:00:00.000Z',
      SMS_IR_ORDER_CANCELLED_TEMPLATE_ID: 201,
      SMS_IR_ORDER_EXPIRED_TEMPLATE_ID: 202,
      SMS_IR_ORDER_READY_TEMPLATE_ID: 203,
    } as Record<string, number | boolean | string>)[key]);
    const ready = kind === OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP;
    fixture.prisma.order.findUnique.mockResolvedValue({ number: 'IRY-123456789-ABCDEF',
      status: ready ? 'PAID' : 'CANCELLED', fulfillment: { id: 'fulfillment-1', status: ready ? 'READY_TO_SHIP' : 'CANCELLED' }, customer: { mobile: '+989121234567' } });
    fixture.prisma.outboxEvent.findUnique.mockResolvedValue({ topic, aggregateType: 'order', aggregateId: 'order-1',
      payload: { fulfillmentId: 'fulfillment-1' }, createdAt: new Date('2020-01-02T00:00:00.000Z') });
    return fixture;
  }

  it.each(statusKinds)('dispatches only the approved template for %s', async (kind, topic, purpose, templateId) => {
    const { service, provider, effect } = statusFixture(kind, topic);
    expect(await service.dispatchBatch()).toMatchObject({ accepted: 1 });
    expect(provider.requests).toEqual([{ purpose, templateId, parameters: { Order: 'IRY-123456789-ABCDEF' },
      destination: '+989121234567', correlationId: 'effect-1' }]);
    expect(effect.status).toBe(OutboxEffectStatus.COMPLETED);
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(1);
  });

  it('never sends an ID cleared after selection or after claiming, and safely requeues known-unsent claims', async () => {
    const { prisma, provider, config, effect } = statusFixture(statusKinds[0][0], statusKinds[0][1]);
    const resolveOptionalStatuses = vi.fn()
      .mockResolvedValueOnce({ order_cancelled: 201 })
      .mockResolvedValueOnce({ order_cancelled: 201 })
      .mockResolvedValueOnce({});
    const service = new CustomerSmsDeliveryService(prisma as unknown as PrismaService, provider,
      config as unknown as ConfigService, { resolve: vi.fn(), resolveOptionalStatuses });
    expect(await service.dispatchBatch()).toMatchObject({ pending: 1, accepted: 0 });
    expect(provider.requests).toHaveLength(0);
    expect(effect).toMatchObject({ attemptCount: 0, status: OutboxEffectStatus.PENDING, lastResultCode: 'template_changed_before_send' });
  });

  it('keeps additional statuses disabled without actual activation cutoff', async () => {
    const { service, provider, effect, config } = statusFixture(statusKinds[0][0], statusKinds[0][1]);
    config.get.mockImplementation(key => ({ SMS_IR_ORDER_STATUS_ENABLED: true } as Record<string, boolean>)[key]);
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
    expect(effect.attemptCount).toBe(0);
  });

  it('suppresses historical event even if a stale candidate were returned', async () => {
    const { service, provider, prisma } = statusFixture(statusKinds[1][0], statusKinds[1][1]);
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'ORDER_EXPIRED', aggregateType: 'order', aggregateId: 'order-1',
      payload: {}, createdAt: new Date(0) });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
    expect(prisma.outboxEffect.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: expect.arrayContaining([expect.objectContaining({
        event: { createdAt: { gte: new Date('2020-01-01T00:00:00.000Z') } },
      })]) }),
    }));
  });

  it.each(['SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'])('suppresses a stale ready message after %s', async status => {
    const { service, provider, prisma } = statusFixture(statusKinds[2][0], statusKinds[2][1]);
    prisma.order.findUnique.mockResolvedValue({ number: 'IRY-123456789-ABCDEF',
      status: 'PAID', fulfillment: { id: 'fulfillment-1', status }, customer: { mobile: '+989121234567' } });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
  });
  it('suppresses ready after loss of payment settlement proof', async () => {
    const { service, provider, prisma } = statusFixture(statusKinds[2][0], statusKinds[2][1]);
    prisma.payment.findMany.mockResolvedValue([]);
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
  });
  it('does not send when the event is for a different fulfillment', async () => {
    const { service, provider, prisma } = statusFixture(statusKinds[2][0], statusKinds[2][1]);
    prisma.outboxEvent.findUnique.mockResolvedValue({ topic: 'ORDER_READY_TO_SHIP', aggregateType: 'order', aggregateId: 'order-1',
      payload: { fulfillmentId: 'other' }, createdAt: new Date('2020-01-02T00:00:00.000Z') });
    await service.dispatchBatch();
    expect(provider.requests).toHaveLength(0);
  });
});


describe('New receipt enrollment is restricted to accepted sends after activation', () => {
  it.each([{ status: 'accepted', providerMessageId: '42' } as const, { status: 'unknown_result' } as const])('enrolls only provider accepted evidence ($status)', async result => {
    const { prisma, config, provider, effect } = setup(result);
    const getDeliveryReport = vi.fn();
    config.get.mockImplementation(key => ({
      SMS_IR_ORDER_PAID_TEMPLATE_ID: 123, SMS_IR_DELIVERY_REPORT_ENABLED: true,
      SMS_IR_DELIVERY_REPORT_FROM: '2020-01-01T00:00:00.000Z',
    } as Record<string, number | boolean | string>)[key]);
    const worker = new CustomerSmsDeliveryService(prisma as unknown as PrismaService,
      { send: provider.send.bind(provider), getDeliveryReport }, config as unknown as ConfigService);
    await worker.dispatchBatch();
    expect(getDeliveryReport).not.toHaveBeenCalled();
    if (result.status === 'accepted') expect(effect).toMatchObject({ smsDeliveryState: 'accepted', smsDeliveryNextCheckAt: expect.any(Date) });
    else expect(effect).not.toHaveProperty('smsDeliveryState');
  });

  it('does not enroll a pre-cutoff dispatch accepted after the commissioning instant', async () => {
    vi.useFakeTimers();
    try {
      const before = new Date("2026-12-25T10:00:00.000Z");
      const cutoff = new Date("2026-12-25T10:00:01.000Z");
      vi.setSystemTime(before);
      const { prisma, provider, config, effect } = setup();
      config.get.mockImplementation(key => ({
        SMS_IR_ORDER_PAID_TEMPLATE_ID: 123, SMS_IR_DELIVERY_REPORT_ENABLED: true,
        SMS_IR_DELIVERY_REPORT_FROM: cutoff.toISOString(),
      } as Record<string, number | boolean | string>)[key]);
      const worker = new CustomerSmsDeliveryService(prisma as unknown as PrismaService,
        { send: vi.fn(async request => { vi.setSystemTime(cutoff); return provider.send(request); }),
          getDeliveryReport: vi.fn() }, config as unknown as ConfigService);
      await worker.dispatchBatch();
      expect(effect).toMatchObject({ status: OutboxEffectStatus.COMPLETED, lastAttemptAt: before });
      expect(effect).not.toHaveProperty('smsDeliveryState');
    } finally { vi.useRealTimers(); }
  });

  it('does not enroll when cutoff is future or absent', async () => {
    const { prisma, effect, provider, config } = setup();
    config.get.mockImplementation(key => ({
      SMS_IR_ORDER_PAID_TEMPLATE_ID: 123, SMS_IR_DELIVERY_REPORT_ENABLED: true,
      SMS_IR_DELIVERY_REPORT_FROM: '2099-01-01T00:00:00.000Z',
    } as Record<string, number | boolean | string>)[key]);
    const worker = new CustomerSmsDeliveryService(prisma as unknown as PrismaService,
      { send: provider.send.bind(provider), getDeliveryReport: vi.fn() }, config as unknown as ConfigService);
    await worker.dispatchBatch();
    expect(effect).not.toHaveProperty('smsDeliveryState');
  });
});
