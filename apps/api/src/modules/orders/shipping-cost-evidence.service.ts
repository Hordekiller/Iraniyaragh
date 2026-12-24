import { ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, type ShippingCostEvidenceRevision } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { withSerializableRetry, isPrismaTransactionConflict } from '../../common/serializable-retry';
import { shipmentHash } from './shipment-command-utils';
import { evidenceId, evidenceInput, evidenceList, evidenceRevision } from './shipping-cost-evidence.validation';

function summary(row: ShippingCostEvidenceRevision) {
  return { id: row.id, orderId: row.orderId, fulfillmentId: row.fulfillmentId, shipmentId: row.shipmentId, revision: row.revision, packageCount: row.packageCount,
    goodsWeightGrams: row.goodsWeightGrams, packagingWeightGrams: row.packagingWeightGrams, grossWeightGrams: row.grossWeightGrams,
    outerLengthMm: row.outerLengthMm, outerWidthMm: row.outerWidthMm, outerHeightMm: row.outerHeightMm,
    measuredAt: row.measuredAt.toISOString(), carrierCostRial: row.carrierCostRial?.toString() ?? null, packagingCostRial: row.packagingCostRial?.toString() ?? null,
    createdAt: row.createdAt.toISOString(), evidenceStatus: 'STAFF_RECORDED_NOT_VERIFIED' as const };
}
const missing = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Order or measurement revision not found.' });
const conflict = () => new ConflictException({ code: 'SHIPPING_EVIDENCE_CONFLICT', message: 'Review the current paid order, fulfillment, shipment and measurement revision.' });
const unavailable = () => new InternalServerErrorException({ code: 'SHIPPING_EVIDENCE_UNAVAILABLE', message: 'Measurement could not be confirmed; retry with the same key.' });
@Injectable()
export class ShippingCostEvidenceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService) {}
  async list(orderValue: unknown, raw: unknown) {
    const orderId = evidenceId(orderValue);
    const { beforeRevision, limit } = evidenceList(raw);
    try {
      if (!await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } })) throw missing();
      const rows = await this.prisma.shippingCostEvidenceRevision.findMany({ where: { orderId, revision: beforeRevision === undefined ? undefined : { lt: beforeRevision } },
        orderBy: { revision: 'desc' }, take: limit + 1 });
      const items = rows.slice(0, limit).map(summary);
      return { data: { items, nextBeforeRevision: rows.length > limit ? items[items.length - 1].revision : null } };
    } catch (error) { return this.fail(error); }
  }
  async read(orderValue: unknown, revisionValue: unknown) {
    const orderId = evidenceId(orderValue);
    const revision = evidenceRevision(revisionValue);
    try {
      const row = await this.prisma.shippingCostEvidenceRevision.findUnique({ where: { orderId_revision: { orderId, revision } } });
      if (!row) throw missing();
      return { data: { measurement: { ...summary(row), carrier: row.carrier, weighingReference: row.weighingReference, carrierCostReference: row.carrierCostReference,
        carrierCostRecordedAt: row.carrierCostRecordedAt?.toISOString() ?? null, packagingCostReference: row.packagingCostReference,
        packagingCostRecordedAt: row.packagingCostRecordedAt?.toISOString() ?? null, reason: row.reason, actorId: row.actorId } } };
    } catch (error) { return this.fail(error); }
  }
  async record(orderValue: unknown, raw: unknown, context: { actorId: string; requestId: string; idempotencyKey: string }) {
    const orderId = evidenceId(orderValue);
    const input = evidenceInput(raw);
    if (!context.actorId || !context.requestId || context.requestId.length > 100 || context.requestId === 'no-request-id') throw unavailable();
    const commandKeyHash = shipmentHash(normalizeIdempotencyKey(context.idempotencyKey));
    const commandFingerprint = shipmentHash(JSON.stringify([orderId, input]));
    try {
      const result = await withSerializableRetry({ isContention: isPrismaTransactionConflict, conflictMessage: 'Measurement changed concurrently; reload the current order.', operation: () =>
        this.prisma.$transaction(async tx => {
          const [hi, lo] = advisoryLockIdKey('order', orderId);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int, ${lo}::int)`;
          await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
          const prior = await tx.shippingCostEvidenceRevision.findUnique({ where: { actorId_commandKeyHash: { actorId: context.actorId, commandKeyHash } } });
          if (prior) {
            if (prior.commandFingerprint !== commandFingerprint) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This key belongs to a different measurement.' });
            return prior;
          }
          const order = await tx.order.findUnique({ where: { id: orderId }, select: { status: true, fulfillment: { select: { id: true, status: true } },
            shipment: { select: { id: true, fulfillmentId: true, carrier: true } },
            payments: { where: { status: 'PAID' }, select: { id: true }, take: 1 },
            items: { select: { quantity: true, fulfillmentPick: { select: { quantity: true, fulfillmentId: true } } } } } });
          if (!order) throw missing();
          const f = order.fulfillment;
          if (order.status !== 'PAID' || !order.payments.length || !f || f.id !== input.fulfillmentId ||
            !['READY_TO_SHIP','SHIPPED','DELIVERED'].includes(f.status) || !order.items.length ||
            order.items.some(i => i.fulfillmentPick?.quantity !== i.quantity || i.fulfillmentPick.fulfillmentId !== f.id) ||
            (order.shipment?.id ?? null) !== input.shipmentId ||
            (order.shipment ? (order.shipment.fulfillmentId !== f.id || input.carrier !== order.shipment.carrier || f.status === 'READY_TO_SHIP') : f.status !== 'READY_TO_SHIP')) throw conflict();
          const [all, consumed] = await Promise.all([tx.stockReservation.count({ where: { orderId } }), tx.stockReservation.count({ where: { orderId, status: 'CONSUMED' } })]);
          if (all === 0 || all !== consumed) throw conflict();
          const head = await tx.shippingCostEvidenceRevision.findFirst({ where: { orderId }, orderBy: { revision: 'desc' } });
          if ((head?.revision ?? null) !== input.expectedRevision) throw conflict();
          const row = await tx.shippingCostEvidenceRevision.create({ data: {
            orderId, fulfillmentId: f.id, shipmentId: input.shipmentId, revision: (head?.revision ?? 0) + 1, packageCount: 1,
            goodsWeightGrams: input.goodsWeightGrams, packagingWeightGrams: input.packagingWeightGrams, grossWeightGrams: input.grossWeightGrams,
            outerLengthMm: input.outerLengthMm, outerWidthMm: input.outerWidthMm, outerHeightMm: input.outerHeightMm, measuredAt: new Date(input.measuredAt),
            weighingReference: input.weighingReference, carrier: input.carrier, carrierCostRial: input.carrierCost ? BigInt(input.carrierCost.amountRial) : null,
            carrierCostReference: input.carrierCost?.reference ?? null, carrierCostRecordedAt: input.carrierCost ? new Date(input.carrierCost.recordedAt) : null,
            packagingCostRial: input.packagingCost ? BigInt(input.packagingCost.amountRial) : null, packagingCostReference: input.packagingCost?.reference ?? null,
            packagingCostRecordedAt: input.packagingCost ? new Date(input.packagingCost.recordedAt) : null,
            reason: input.reason, actorId: context.actorId, requestId: context.requestId, commandKeyHash, commandFingerprint,
          } });
          await this.audit.record({ action: 'shipping.measurement.recorded', entityType: 'shipping_cost_evidence', entityId: row.id, actorId: context.actorId,
            requestId: context.requestId, metadata: { orderId, revision: row.revision, previousRevisionId: head?.id ?? null,
              carrierCostRecorded: row.carrierCostRial !== null, packagingCostRecorded: row.packagingCostRial !== null, externallyVerified: false } }, tx);
          return row;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 }) });
      return { data: { measurement: summary(result) } };
    } catch (error) { return this.fail(error); }
  }
  private fail(error: unknown): never {
    if (error instanceof HttpException) throw error;
    throw unavailable();
  }
}
