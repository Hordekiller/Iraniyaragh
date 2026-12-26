import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { SmsTemplateSettingsUpdate } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { SmsTemplateSettingsService } from './sms-template-settings.service';

type Row = { otpTemplateId: bigint | null; orderPaidTemplateId: bigint | null;
  shipmentDispatchedTemplateId: bigint | null; shipmentDeliveredTemplateId: bigint | null; shipmentTrackingTemplateId: bigint | null;
  orderCancelledTemplateId: bigint | null; orderExpiredTemplateId: bigint | null; orderReadyTemplateId: bigint | null;
  version: number; updatedAt: Date };
const required: SmsTemplateSettingsUpdate = { expectedVersion: 0, idempotencyKey: 'unit-template-key',
  otpTemplateId: 201, orderPaidTemplateId: 202, shipmentDispatchedTemplateId: 203, shipmentDeliveredTemplateId: 204 };
const env = { NODE_ENV: 'staging', SMS_PROVIDER_MODE: 'smsir',
  SMS_IR_OTP_TEMPLATE_ID: 101, SMS_IR_ORDER_PAID_TEMPLATE_ID: 102,
  SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID: 103, SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID: 104,
  SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 105, SMS_IR_ORDER_CANCELLED_TEMPLATE_ID: 106,
  SMS_IR_ORDER_EXPIRED_TEMPLATE_ID: 107, SMS_IR_ORDER_READY_TEMPLATE_ID: 108 };
function fixture(changes: Record<string, unknown> = {}) {
  let row: Row | null = null;
  const save = ({ data }: { data: Omit<Row,'updatedAt'> }) => { row = { ...data, updatedAt: new Date('2026-12-25T00:00:00.000Z') }; return row; };
  const db = { smsTemplateSettings: { findUnique: vi.fn(async () => row), create: vi.fn(async data => save(data)), update: vi.fn(async data => save(data)) },
    smsTemplateCommandRecord: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
    auditLog: { create: vi.fn().mockResolvedValue({}) }, $executeRaw: vi.fn(), doorCatalogRevision: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(db)) };
  const service = new SmsTemplateSettingsService(db as unknown as PrismaService, new ConfigService({ ...env, ...changes }));
  return { service, db };
}
describe('Optional SMS templates and old clients', () => {
  it('reads one coherent settings snapshot including optional environment defaults', async () => {
    const { service, db } = fixture();
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(await service.resolveOptionalStatuses()).toEqual({ order_cancelled: 106, order_expired: 107, order_ready: 108 });
    expect(db.smsTemplateSettings.findUnique).toHaveBeenCalledTimes(2);
    await expect(service.resolve('shipment_tracking')).resolves.toBe(105);
    await expect(service.resolve('customer_login')).resolves.toBe(101);
  });
  it('does not let an invalid optional environment binding break OTP; optional send purposes fail closed', async () => {
    const { service } = fixture({ SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID: 101, SMS_IR_ORDER_CANCELLED_TEMPLATE_ID: 0 });
    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(await service.resolve('customer_login')).toBe(101);
    expect(await service.resolve('shipment_tracking')).toBeUndefined();
    expect(await service.resolveOptionalStatuses()).toEqual({});
  });
  it('persists explicit optional values, preserves omission from old clients and allows explicit clear', async () => {
    const { service, db } = fixture();
    const saved = await service.update('staff-test', 'request-1', { ...required,
      shipmentTrackingTemplateId: 205, orderReadyTemplateId: 208 });
    expect(saved).toMatchObject({ shipmentTrackingTemplateId: 205, orderReadyTemplateId: 208,
      orderCancelledTemplateId: 106, orderExpiredTemplateId: 107, version: 1 });
    const second = await service.update('staff-test', 'request-2', { ...required,
      expectedVersion: 1, idempotencyKey: 'second-key', orderReadyTemplateId: null, orderCancelledTemplateId: 206 });
    expect(second).toMatchObject({ shipmentTrackingTemplateId: 205, orderReadyTemplateId: null, orderCancelledTemplateId: 206, orderExpiredTemplateId: 107, version: 2 });
    expect(await service.resolveOptionalStatuses()).toEqual({ order_cancelled: 206, order_expired: 107 });
    expect(db.smsTemplateSettings.update).toHaveBeenCalledOnce();
    expect(await service.resolve('order_ready')).toBeUndefined();
    await expect(service.update('staff-test','request-conflict',{...required,expectedVersion:2,orderReadyTemplateId:205})).rejects.toMatchObject({status:400});
  });
  it('replays the original legacy hash and normalizes absent optional response fields without writing', async () => {
    const { service, db } = fixture();
    const { expectedVersion } = required;
    const payload = { otpTemplateId: 201, orderPaidTemplateId: 202, shipmentDispatchedTemplateId: 203, shipmentDeliveredTemplateId: 204 };
    const payloadHash = createHash('sha256').update(JSON.stringify([expectedVersion,201,202,203,204])).digest('hex');
    db.smsTemplateCommandRecord.findUnique.mockResolvedValueOnce({ payloadHash, responseJson: { ...payload, version: 1, updatedAt: null } });
    expect(await service.update('staff-test','request-legacy',required)).toMatchObject({
      version:1, shipmentTrackingTemplateId:null, orderCancelledTemplateId:null, orderReadyTemplateId:null, orderExpiredTemplateId:null });
    expect(db.smsTemplateSettings.create).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });
});
