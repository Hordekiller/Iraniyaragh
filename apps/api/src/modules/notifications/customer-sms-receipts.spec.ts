import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { CustomerSmsDeliveryService } from './customer-sms-delivery.service';
import type { SmsDeliveryReport } from './sms-provider';
import { SmsOperatorTestService } from './sms-operator-test.service';

function fixture(result?: SmsDeliveryReport) {
  const lastAttemptAt = new Date(Date.now() - 180_000);
  const effect = { id: 'effect-1', providerMessageId: '42', status: 'COMPLETED', lastResultCode: 'accepted',
    lastAttemptAt, attemptCount: 1, smsDeliveryState: 'accepted', smsDeliveryCheckCount: 0,
    smsDeliveryNextCheckAt: new Date(0) as Date | null, smsDeliveryCheckedAt: null as Date | null };
  let leaseNext = new Date(0);
  const prisma = {
    smsDeliveryPollLease: { updateMany: vi.fn(async ({ where, data }: { where: { nextPollAt: { lte?: Date; lt?: Date } }; data: { nextPollAt: Date } }) => {
      const allowed = where.nextPollAt.lte ? leaseNext <= where.nextPollAt.lte : leaseNext < where.nextPollAt.lt!;
      if (!allowed) return { count: 0 }; leaseNext = data.nextPollAt; return { count: 1 };
    }) },
    outboxEffect: { findMany: vi.fn(async () => [effect]),
      updateMany: vi.fn(async ({ where, data }: { where: { smsDeliveryCheckCount: number }; data: Record<string, unknown> }) => {
        if (where.smsDeliveryCheckCount !== effect.smsDeliveryCheckCount) return { count: 0 };
        Object.assign(effect, data); return { count: 1 };
      }) },
  };
  const provider = { send: vi.fn(), getDeliveryReport: vi.fn(async () => result ?? {
    status: 'reported' as const, state: 'handset_delivered' as const, sendDateTime: Math.floor(lastAttemptAt.getTime() / 1000),
  }) };
  const config = new ConfigService({ SMS_IR_DELIVERY_REPORT_ENABLED: true, SMS_IR_DELIVERY_REPORT_FROM: '2020-01-01T00:00:00.000Z' });
  const worker = () => new CustomerSmsDeliveryService(prisma as unknown as PrismaService, provider, config);
  return { effect, prisma, provider, worker, config };
}
describe('Read-only transactional receipt reconciliation', () => {
  it('requires the private flag/cutoff, never touches provider or lease when disabled', async () => {
    const { prisma, provider, config, worker } = fixture();
    config.set('SMS_IR_DELIVERY_REPORT_ENABLED', false);
    expect(await worker().reconcileDeliveryBatch()).toEqual({ checked: 0, reported: 0 });
    expect(prisma.smsDeliveryPollLease.updateMany).not.toHaveBeenCalled();
    expect(provider.getDeliveryReport).not.toHaveBeenCalled();
  });
  it('globally claims one poll, uses only a stored accepted ID, and never changes the send attempt/status', async () => {
    const { effect, provider, worker, prisma } = fixture();
    const results = await Promise.all([worker().reconcileDeliveryBatch(), worker().reconcileDeliveryBatch()]);
    expect(results.reduce((total, r) => total + r.checked, 0)).toBe(1);
    expect(provider.getDeliveryReport).toHaveBeenCalledExactlyOnceWith('42');
    expect(provider.send).not.toHaveBeenCalled();
    expect(effect).toMatchObject({ providerMessageId: '42', status: 'COMPLETED', lastResultCode: 'accepted',
      attemptCount: 1, smsDeliveryState: 'handset_delivered', smsDeliveryCheckCount: 1, smsDeliveryNextCheckAt: null });
    expect(prisma.outboxEffect.findMany).toHaveBeenCalledWith(expect.objectContaining({
      take: 5, where: expect.objectContaining({ status: 'COMPLETED', lastResultCode: 'accepted',
        lastAttemptAt: { gte: new Date('2020-01-01T00:00:00.000Z') } }),
    }));
  });
  it('carrier receipt remains nonterminal and schedules a delayed next read', async () => {
    const { effect, provider, worker } = fixture({ status: 'reported', state: 'carrier_received',
      sendDateTime: Math.floor((Date.now() - 180_000) / 1000) });
    await worker().reconcileDeliveryBatch();
    expect(effect.smsDeliveryState).toBe('carrier_received');
    expect(effect.smsDeliveryNextCheckAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect(provider.send).not.toHaveBeenCalled();
  });
  it('does not accept an unrelated old report timestamp', async () => {
    const { effect, worker, provider } = fixture({ status: 'reported', state: 'handset_delivered', sendDateTime: 1 });
    expect(await worker().reconcileDeliveryBatch()).toEqual({ checked: 1, reported: 0 });
    expect(effect.smsDeliveryState).toBe('unknown');
    expect(provider.send).not.toHaveBeenCalled();
  });
  it('uses global backoff on a provider throttle and never retries by sending', async () => {
    const { effect, provider, worker, prisma } = fixture({ status: 'rate_limited' });
    await worker().reconcileDeliveryBatch();
    expect(effect.smsDeliveryNextCheckAt!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(prisma.smsDeliveryPollLease.updateMany).toHaveBeenCalledTimes(2);
    expect(provider.send).not.toHaveBeenCalled();
    expect(await worker().reconcileDeliveryBatch()).toEqual({ checked: 0, reported: 0 });
  });
  it('stops after eight receipt attempts without claiming handset delivery', async () => {
    const { effect, worker } = fixture({ status: 'reported', state: 'telecom_processing',
      sendDateTime: Math.floor((Date.now() - 180_000) / 1000) });
    effect.smsDeliveryCheckCount = 7;
    await worker().reconcileDeliveryBatch();
    expect(effect).toMatchObject({ smsDeliveryCheckCount: 8, smsDeliveryState: 'unknown', smsDeliveryNextCheckAt: null });
  });
  it('preserves acceptance and never polls after an atomic row-claim loss', async () => {
    const { prisma, worker, provider } = fixture();
    prisma.outboxEffect.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await worker().reconcileDeliveryBatch()).toEqual({ checked: 0, reported: 0 });
    expect(provider.getDeliveryReport).not.toHaveBeenCalled();
  });
});


describe('Receipt poll resilience and summary', () => {
  it('preserves prior authoritative carrier status when an older processing report arrives', async () => {
    const { effect, worker } = fixture({ status: 'reported', state: 'telecom_processing',
      sendDateTime: Math.floor((Date.now() - 180_000) / 1000) });
    effect.smsDeliveryState = 'carrier_received';
    await worker().reconcileDeliveryBatch();
    expect(effect.smsDeliveryState).toBe('carrier_received');
  });
  it('stops shared polling on a provider exception and keeps previous carrier evidence', async () => {
    const { effect, provider, worker, prisma } = fixture();
    effect.smsDeliveryState = 'carrier_received'; provider.getDeliveryReport.mockRejectedValue(new Error('private error'));
    await worker().reconcileDeliveryBatch();
    expect(effect.smsDeliveryState).toBe('carrier_received');
    expect(prisma.smsDeliveryPollLease.updateMany).toHaveBeenCalledTimes(2);
    expect(provider.send).not.toHaveBeenCalled();
  });
  it.each(['handset_not_delivered', 'telecom_not_reached', 'delivery_error', 'blacklisted'] as const)('records vendor negative state %s without resending', async state => {
    const { effect, worker, provider } = fixture({ status: 'reported', state, sendDateTime: Math.floor((Date.now() - 180_000) / 1000) });
    await worker().reconcileDeliveryBatch();
    expect(effect).toMatchObject({ smsDeliveryState: state, smsDeliveryNextCheckAt: null });
    expect(provider.send).not.toHaveBeenCalled();
  });
  it('exposes only disjoint aggregate counts and preserves actual customer send time', async () => {
    const customerTime = new Date('2026-12-25T00:01:00.000Z');
    const prisma = { smsOperatorTestSend: { findFirst: vi.fn().mockResolvedValue({ updatedAt: new Date('2026-12-25T00:00:00.000Z') }) },
      outboxEffect: { findFirst: vi.fn().mockResolvedValue({ lastAttemptAt: customerTime }),
        groupBy: vi.fn().mockResolvedValue([
          { smsDeliveryState: 'handset_delivered', _count: { _all: 2 } },
          { smsDeliveryState: 'carrier_received', _count: { _all: 1 } },
          { smsDeliveryState: 'accepted', _count: { _all: 1 } },
          { smsDeliveryState: 'telecom_processing', _count: { _all: 2 } },
          { smsDeliveryState: 'blacklisted', _count: { _all: 3 } },
          { smsDeliveryState: 'unknown', _count: { _all: 4 } },
        ]) } };
    const service = new SmsOperatorTestService(prisma as unknown as PrismaService, new ConfigService({ SMS_IR_DELIVERY_REPORT_FROM: new Date(Date.now() - 60_000).toISOString() }), { send: vi.fn() });
    expect(await service.deliverySummary()).toEqual({ windowHours: 168, accepted: 13, handsetDelivered: 2,
      carrierAccepted: 1, pending: 3, failed: 3, unknown: 4 });
    expect(prisma.outboxEffect.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ lastAttemptAt: { gte: expect.any(Date) } }) }));
    expect(await service.lastAcceptedAt()).toBe(customerTime.toISOString());
    expect(prisma.outboxEffect.findFirst).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { lastAttemptAt: 'desc' }, select: { lastAttemptAt: true } }));
  });
  it('scopes aggregate to the effective cutoff or rolling week, never including retired older pending rows', async () => {
    const groupBy = vi.fn().mockResolvedValue([]);
    const prisma = { outboxEffect: { groupBy } };
    const cutoff = new Date(Date.now() - 60_000);
    const config = new ConfigService({ SMS_IR_DELIVERY_REPORT_FROM: cutoff.toISOString() });
    const service = new SmsOperatorTestService(prisma as unknown as PrismaService, config, { send: vi.fn() });
    expect((await service.deliverySummary()).accepted).toBe(0);
    expect(groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ lastAttemptAt: { gte: cutoff } }) }));
    config.set('SMS_IR_DELIVERY_REPORT_FROM', new Date(Date.now() + 60_000).toISOString());
    expect((await service.deliverySummary()).accepted).toBe(0);
    expect(groupBy).toHaveBeenCalledOnce();
    config.set('SMS_IR_DELIVERY_REPORT_FROM', undefined);
    expect((await service.deliverySummary()).accepted).toBe(0);
    expect(groupBy).toHaveBeenCalledOnce();
  });

});
