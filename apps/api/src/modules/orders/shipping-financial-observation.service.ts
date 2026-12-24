import { ConflictException, HttpException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma, type ShippingReconciliationRevision } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { advisoryLockIdKey } from '../../common/advisory-lock';
import { normalizeIdempotencyKey } from '../../common/idempotency-key';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { shipmentHash, storeShipmentCommandReplay } from './shipment-command-utils';
import { evidenceId } from './shipping-cost-evidence.validation';
import { calculateShippingObservationMetrics } from './shipping-cost-reconciliation';
import { requireShippingObservationPolicy, observationInput, observationHistoryInput, SHIPPING_FINANCIAL_OBSERVATION_POLICY } from './shipping-financial-observation.validation';

const scope = 'shipping.financial-observation.record:staff';
const missing = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Order not found.' });
const conflict = () => new ConflictException({ code: 'SHIPPING_OBSERVATION_CONFLICT', message: 'Current independent documentary evidence and exact paid order allocation are required.' });
const unavailable = () => new InternalServerErrorException({ code: 'SHIPPING_OBSERVATION_UNAVAILABLE', message: 'Observation could not be confirmed; retry the same command key.' });

function view(row: ShippingReconciliationRevision) {
  return { id: row.id, orderId: row.orderId, revision: row.revision, costEvidenceRevisionId: row.costEvidenceRevisionId,
    costEvidenceReviewId: row.costEvidenceReviewId, status: row.status, sourceOrderVersion: row.sourceOrderVersion,
    sourceGatewayEnvironment: row.sourceGatewayEnvironment, estimatedShippingRial: row.estimatedShippingRial.toString(),
    shippingDiscountRial: row.shippingDiscountRial.toString(), customerCollectedShippingRial: row.customerCollectedShippingRial.toString(),
    actualCarrierCostRial: row.actualCarrierCostRial.toString(), actualPackagingCostRial: row.actualPackagingCostRial.toString(),
    actualShippingCostRial: row.actualShippingCostRial.toString(), grossVarianceRial: row.grossVarianceRial.toString(),
    merchantFundingBeforeSettlementRial: row.merchantFundingBeforeSettlementRial.toString(),
    customerCollectedOverActualCostRial: row.customerCollectedOverActualCostRial.toString(), createdAt: row.createdAt.toISOString(),
    providerVerified: false as const, financialAdjustmentAuthorized: false as const };
}
type ObservationResponse = { data: { observation: ReturnType<typeof view> } };

@Injectable()
export class ShippingFinancialObservationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(SHIPPING_FINANCIAL_OBSERVATION_POLICY) private readonly runtimePolicy: unknown,
  ) {}

  async history(orderValue: unknown, raw: unknown) {
    requireShippingObservationPolicy(this.runtimePolicy);
    const orderId = evidenceId(orderValue);
    const { beforeRevision, limit } = observationHistoryInput(raw);
    try {
      if (!await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } })) throw missing();
      const rows = await this.prisma.shippingReconciliationRevision.findMany({ where: { orderId,
        revision: beforeRevision === undefined ? undefined : { lt: beforeRevision } }, orderBy: { revision: 'desc' }, take: limit + 1 });
      const items = rows.slice(0, limit).map(view);
      return { data: { items, nextBeforeRevision: rows.length > limit ? items[items.length - 1].revision : null,
        immutableHistoricalSnapshots: true as const, financialAdjustmentAuthorized: false as const } };
    } catch (error) { return this.fail(error); }
  }

  async record(orderValue: unknown, raw: unknown, context: { actorId: string; requestId: string; idempotencyKey: string }) {
    const policy = requireShippingObservationPolicy(this.runtimePolicy);
    const orderId = evidenceId(orderValue), input = observationInput(raw);
    if (!context.actorId || !context.requestId || context.requestId.length > 100 || context.requestId === 'no-request-id') throw unavailable();
    const keyHash = shipmentHash(normalizeIdempotencyKey(context.idempotencyKey));
    const fingerprint = shipmentHash(JSON.stringify([orderId, context.actorId, input, policy.approvedRevision,
      policy.gatewayEnvironment, policy.amountCapRial.toString(), policy.maxGrossWeightGrams, policy.maxOuterDimensionMm]));
    try {
      return await withSerializableRetry({ isContention: isPrismaTransactionConflict, backoffMs: 25,
        conflictMessage: 'Observation changed concurrently; reload the current order.',
        operation: () => this.prisma.$transaction(async tx => {
          const [hi, lo] = advisoryLockIdKey('order', orderId);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${hi}::int,${lo}::int)`;
          await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${orderId} FOR UPDATE`;
          const replay = await tx.orderCommandIdempotencyRecord.findUnique({ where: { orderId_scope_keyHash: { orderId, scope, keyHash } } });
          if (replay) {
            if (replay.fingerprint !== fingerprint || !replay.responseJson) throw new ConflictException({ code: 'IDEMPOTENCY_CONFLICT', message: 'This key belongs to another observation.' });
            // Historical immutable fact, not renewed authorization. Database
            // retention may later prune the replay; the unique review binding
            // still prevents a duplicate observation after expiry.
            return replay.responseJson as unknown as ObservationResponse;
          }
          const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, version: true, status: true,
            subtotal: true, shipping: true, discount: true, grandTotal: true,
            shippingQuote: { select: { id: true, consumedAt: true, amount: true, shippingDiscount: true,
              methodCode: true, policyRevision: true, pricePolicyRevision: true } },
            invoiceDocument: { select: { id: true, payloadHash: true } },
            payments: { where: { status: { in: ['PENDING','PAID','PARTIALLY_REFUNDED','REFUNDED'] } },
              select: { id: true, status: true, provider: true, amount: true, refundedAmount: true, gatewayEnvironment: true, referenceId: true }, take: 2 },
          } });
          if (!order) throw missing();
          const q = order.shippingQuote, p = order.payments[0];
          if (order.status !== 'PAID' || order.version !== input.expectedOrderVersion ||
            !q || !q.consumedAt || q.shippingDiscount === null || q.amount !== order.shipping ||
            order.discount < q.shippingDiscount || order.grandTotal <= 0n || order.subtotal + order.shipping - order.discount !== order.grandTotal ||
            order.payments.length !== 1 || !p || p.status !== 'PAID' || p.provider !== 'zarinpal' ||
            p.amount !== order.grandTotal || p.refundedAmount !== 0n || !p.referenceId?.trim() ||
            p.gatewayEnvironment !== policy.gatewayEnvironment) throw conflict();
          const evidence = await tx.shippingCostEvidenceRevision.findFirst({ where: { orderId }, orderBy: { revision: 'desc' } });
          if (!evidence || evidence.revision !== input.expectedEvidenceRevision || evidence.actorId === context.actorId ||
            evidence.carrierCostRial === null || evidence.packagingCostRial === null || evidence.grossWeightGrams > policy.maxGrossWeightGrams ||
            [evidence.outerLengthMm,evidence.outerWidthMm,evidence.outerHeightMm].some(v => v > policy.maxOuterDimensionMm)) throw conflict();
          const review = await tx.shippingCostEvidenceReview.findFirst({ where: { evidenceRevisionId: evidence.id }, orderBy: { revision: 'desc' } });
          if (!review || review.id !== input.expectedReviewId || review.orderId !== orderId || review.actorId === evidence.actorId ||
            review.status !== 'STAFF_DOCUMENTS_ATTESTED' || review.carrierReceiptKeyHash === null) throw conflict();
          const head = await tx.shippingReconciliationRevision.findFirst({ where: { orderId }, orderBy: { revision: 'desc' }, select: { revision: true, id: true, costEvidenceReviewId: true } });
          if ((head?.revision ?? null) !== input.expectedObservationRevision || head?.costEvidenceReviewId === review.id) throw conflict();
          const [paymentProof, orderProof] = await Promise.all([
            tx.paymentTransition.findMany({ where: { paymentId: p.id, from: 'PENDING', to: 'PAID', reason: 'GATEWAY_VERIFIED' }, select: { id: true }, take: 2 }),
            tx.orderTransition.findMany({ where: { orderId, from: 'PENDING_PAYMENT', to: 'PAID', reason: 'PAYMENT_VERIFIED' }, select: { id: true }, take: 2 }),
          ]);
          if (paymentProof.length !== 1 || orderProof.length !== 1) throw conflict();
          let amounts: ReturnType<typeof calculateShippingObservationMetrics>;
          try {
            amounts = calculateShippingObservationMetrics({ estimatedShippingRial: q.amount,
              shippingDiscountRial: q.shippingDiscount, customerCollectedShippingRial: q.amount - q.shippingDiscount },
            { carrierRial: evidence.carrierCostRial, packagingRial: evidence.packagingCostRial }, policy.amountCapRial);
          } catch { throw conflict(); }

          // The existing DB triggers also verify current dispatch, exact quote
          // identity/customer/promotions, no returns/refunds/credit/custom-door,
          // payment transitions and invoice net shipping. They reject any drift
          // atomically, not merely trusting the TypeScript candidate.
          const row = await tx.shippingReconciliationRevision.create({ data: {
            orderId, costEvidenceRevisionId: evidence.id, costEvidenceReviewId: review.id, revision: (head?.revision ?? 0) + 1,
            status: 'OBSERVED', sourceQuoteId: q.id, sourceQuoteConsumedAt: q.consumedAt, sourceShippingMethodCode: q.methodCode,
            sourceShippingPolicyRevision: q.policyRevision, sourcePricePolicyRevision: q.pricePolicyRevision, sourceOrderVersion: order.version,
            sourceOrderGrandTotalRial: order.grandTotal, paymentId: p.id, sourcePaymentTransitionId: paymentProof[0].id,
            sourceOrderTransitionId: orderProof[0].id, sourceGatewayEnvironment: policy.gatewayEnvironment,
            invoiceId: order.invoiceDocument?.id ?? null, invoicePayloadHash: order.invoiceDocument?.payloadHash ?? null,
            estimatedShippingRial: amounts.estimatedShippingRial, shippingDiscountRial: amounts.shippingDiscountRial,
            customerCollectedShippingRial: amounts.customerCollectedShippingRial, actualCarrierCostRial: amounts.carrierRial,
            actualPackagingCostRial: amounts.packagingRial, actualShippingCostRial: amounts.actualShippingCostRial,
            grossVarianceRial: amounts.grossVarianceRial, merchantFundingBeforeSettlementRial: amounts.merchantFundingBeforeSettlementRial,
            customerCollectedOverActualCostRial: amounts.customerCollectedOverActualCostRial, amountCapRial: policy.amountCapRial,
            reason: input.reason, actorId: context.actorId, requestId: context.requestId,
          } });
          const response: ObservationResponse = { data: { observation: view(row) } };
          await this.audit.record({ action: 'shipping.financial-observation.recorded', entityType: 'shipping_reconciliation_revision',
            entityId: row.id, actorId: context.actorId, requestId: context.requestId, metadata: { orderId,
              previousObservationId: head?.id ?? null, evidenceId: evidence.id, reviewId: review.id, revision: row.revision,
              observationPolicyRevision: policy.approvedRevision, amountCapRial: policy.amountCapRial.toString(),
              maxGrossWeightGrams: policy.maxGrossWeightGrams, maxOuterDimensionMm: policy.maxOuterDimensionMm,
              providerVerified: false, financialAdjustmentAuthorized: false } }, tx);
          await storeShipmentCommandReplay(tx, { orderId, scope, keyHash, fingerprint, response });
          return response;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 }) });
    } catch (error) { return this.fail(error); }
  }

  private fail(error: unknown): never {
    if (error instanceof HttpException) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2004' || (error.code === 'P2010' && ['23514','23503','23001'].includes(String(error.meta?.code))))) throw conflict();
    throw unavailable();
  }
}
