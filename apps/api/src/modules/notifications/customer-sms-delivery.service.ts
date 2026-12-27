import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEffectKind, OutboxEffectStatus } from '@prisma/client';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { hasFulfillmentFinancialProof } from '../orders/fulfillment-financial-proof';
import { SMS_PROVIDER, SMS_TEMPLATE_RESOLVER, type SmsProvider, type SmsSendResult, type SmsTemplateResolver, type SmsPurpose, type SmsDeliveryReport } from './sms-provider';

const KINDS = [
  OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED,
  OutboxEffectKind.CUSTOMER_ORDER_PAID,
  OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED,
  OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED,
] as const;
const OPTIONAL_STATUS_KINDS = [
  OutboxEffectKind.CUSTOMER_ORDER_CANCELLED,
  OutboxEffectKind.CUSTOMER_ORDER_EXPIRED,
  OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP,
] as const;
const MAX_ATTEMPTS = 8;
const DELIVERY_LEASE_ID = 'transactional-dlr';
const TERMINAL_RECEIPTS = new Set(['handset_delivered', 'handset_not_delivered', 'telecom_not_reached', 'delivery_error', 'blacklisted']);
function validTemplateId(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 9_999_999_999;
}

@Injectable()
export class CustomerSmsDeliveryService {
  private reportPollNotBefore = 0;
  private sendNotBefore = 0;
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SMS_PROVIDER) private readonly provider: SmsProvider,
    @Inject(ConfigService) private readonly config: ConfigService<EnvironmentVariables, true>,
    @Optional() @Inject(SMS_TEMPLATE_RESOLVER) private readonly templates?: SmsTemplateResolver,
  ) {}

  /** A bounded worker pass. FAILED is the durable pre-send claim: a crash or
   * ambiguous upstream response can never trigger an automatic duplicate SMS. */
  async dispatchBatch(): Promise<{ claimed: number; accepted: number; pending: number; failed: number }> {
    const now = new Date();
    if (now.getTime() < this.sendNotBefore) return { claimed: 0, accepted: 0, pending: 0, failed: 0 };
    // Separate private gate from OTP/established transactional notices. No
    // historical ORDER_CANCELLED/EXPIRED effect can be newly selected.
    const statusFrom = this.config.get('SMS_IR_ORDER_STATUS_ENABLED', { infer: true }) === true
      ? this.config.get('SMS_IR_ORDER_STATUS_FROM', { infer: true }) : undefined;
    const statusCutoff = typeof statusFrom === 'string' ? Date.parse(statusFrom) : NaN;
    const statusTemplates = new Map<OutboxEffectKind, number>();
    if (Number.isFinite(statusCutoff) && statusCutoff <= now.getTime()) {
      const snapshot = await this.templates?.resolveOptionalStatuses?.();
      for (const kind of OPTIONAL_STATUS_KINDS) {
        const id = snapshot ? snapshot[this.purpose(kind)] : await this.templateId(kind);
        if (validTemplateId(id)) statusTemplates.set(kind, id);
      }
      // Compatibility resolver / direct config must also never share a template.
      if (new Set(statusTemplates.values()).size !== statusTemplates.size) statusTemplates.clear();
    }
    const trackingFrom = this.config.get('SMS_IR_SHIPMENT_TRACKING_ENABLED', { infer: true }) === true
      ? this.config.get('SMS_IR_SHIPMENT_TRACKING_FROM', { infer: true }) : undefined;
    const trackingCutoff = typeof trackingFrom === 'string' ? Date.parse(trackingFrom) : NaN;
    const trackingTemplate = Number.isFinite(trackingCutoff) && trackingCutoff <= now.getTime()
      ? await this.templateId(OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED) : undefined;
    const candidates = await this.prisma.outboxEffect.findMany({
      where: { status: OutboxEffectStatus.PENDING, nextAttemptAt: { lte: now },
        OR: [{ kind: { in: [...KINDS] } },
          ...(statusTemplates.size ? [{ kind: { in: [...statusTemplates.keys()] }, event: { createdAt: { gte: new Date(statusCutoff) } } }] : []),
          ...(validTemplateId(trackingTemplate) ? [{ kind: OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED, event: { createdAt: { gte: new Date(trackingCutoff) } } }] : [])] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 25,
      select: { id: true, eventId: true, kind: true, subjectId: true, attemptCount: true },
    });
    let claimed = 0;
    let accepted = 0;
    let pending = 0;
    let failed = 0;
    for (const effect of candidates) {
      const optionalStatus = OPTIONAL_STATUS_KINDS.some(kind => kind === effect.kind);
      const laterTracking = effect.kind === OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED;
      if (laterTracking && (!validTemplateId(trackingTemplate) || await this.templateId(effect.kind) !== trackingTemplate)) continue;
      // A secondary guard prevents a missed configuration change / stale or
      // malformed event from ever dispatching a new optional message.
      if (optionalStatus && (!statusTemplates.has(effect.kind) ||
          await this.currentOptionalTemplate(effect.kind) !== statusTemplates.get(effect.kind))) continue;
      const attemptCount = effect.attemptCount + 1;
      const attemptAt = new Date();
      const claim = await this.prisma.outboxEffect.updateMany({
        where: { id: effect.id, status: OutboxEffectStatus.PENDING, attemptCount: effect.attemptCount },
        data: {
          status: OutboxEffectStatus.FAILED, attemptCount, lastAttemptAt: attemptAt,
          lastResultCode: 'CLAIMED_UNCERTAIN',
        },
      });
      if (claim.count !== 1) continue;
      claimed++;
      let templateId = laterTracking ? trackingTemplate : optionalStatus ? statusTemplates.get(effect.kind) : await this.templateId(effect.kind);
      let purpose: SmsPurpose = this.purpose(effect.kind);
      const order = await this.prisma.order.findUnique({
        where: { id: effect.subjectId },
        select: { number: true, status: true, fulfillment: { select: { id: true, status: true } }, customer: { select: { mobile: true } } },
      });
      if (!order || !validTemplateId(templateId) || order.number.length > 25) {
        await this.record(effect.id, attemptCount, attemptAt, { status: 'rejected', reason: 'invalid_request' });
        failed++;
        continue;
      }
      if (optionalStatus && !await this.currentStatusEvidence(effect.eventId, effect.subjectId, effect.kind, statusCutoff, order)) {
        // Stale status events are deliberately suppressed, never replayed or
        // counted as provider accepted. Preserve established outbox semantics.
        await this.prisma.outboxEffect.updateMany({
          where: { id: effect.id, status: OutboxEffectStatus.FAILED, attemptCount },
          data: { lastResultCode: 'suppressed_stale_or_invalid_status' },
        });
        failed++;
        continue;
      }
      const parameters: Record<string, string> = { Order: order.number };
      if (laterTracking) {
        const tracking = order.fulfillment?.status === 'SHIPPED'
          ? await this.shipmentTrackingCode(effect.eventId, effect.subjectId, trackingCutoff, true) : null;
        if (tracking === null || await this.templateId(effect.kind) !== trackingTemplate) {
          // Never resend dispatch as a fallback for late, stale or unrepresentable tracking.
          await this.prisma.outboxEffect.updateMany({
            where: { id: effect.id, status: OutboxEffectStatus.FAILED, attemptCount },
            data: { lastResultCode: 'suppressed_stale_or_invalid_tracking' },
          });
          failed++;
          continue;
        }
        parameters.Tracking = tracking;
      } else if (effect.kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED &&
        validTemplateId(trackingTemplate) && trackingTemplate !== templateId &&
        await this.templateId(OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED) === trackingTemplate) {
        const tracking = await this.shipmentTrackingCode(effect.eventId, effect.subjectId, trackingCutoff);
        if (tracking !== null) {
          templateId = trackingTemplate;
          purpose = 'shipment_tracking';
          parameters.Tracking = tracking;
        }
      }
      if (optionalStatus && await this.currentOptionalTemplate(effect.kind) !== templateId) {
        // No provider call has occurred. Do not send with a template that was
        // changed/cleared during this claim. Requeue the known-unsent effect
        // without consuming an SMS attempt; a cleared slot will not be selected.
        const released = await this.prisma.outboxEffect.updateMany({
          where: { id: effect.id, status: OutboxEffectStatus.FAILED, attemptCount },
          data: { status: OutboxEffectStatus.PENDING, attemptCount: effect.attemptCount,
            nextAttemptAt: new Date(Date.now() + 60_000), lastResultCode: 'template_changed_before_send' },
        });
        if (released.count === 1) pending++;
        else failed++;
        continue;
      }
      // Capture template selection without customer data before transport. A
      // crash here leaves the original durable uncertain claim; never replay it.
      const evidence = await this.prisma.outboxEffect.updateMany({
        where: { id: effect.id, status: OutboxEffectStatus.FAILED, attemptCount },
        data: { smsTemplateId: BigInt(templateId), smsTemplatePurpose: purpose },
      });
      if (evidence.count !== 1) { failed++; continue; }
      let result: SmsSendResult;
      try {
        result = await this.provider.send({
          purpose, destination: order.customer.mobile,
          templateId, parameters, correlationId: effect.id,
        });
      } catch {
        // The provider may have accepted the request before throwing.
        result = { status: 'unknown_result' };
      }
      await this.record(effect.id, attemptCount, attemptAt, result);
      if (result.status === 'accepted') accepted++;
      else if (result.status === 'rate_limited' && attemptCount < MAX_ATTEMPTS) pending++;
      else failed++;
      // A proven throttle applies to the provider, not just this recipient.
      // Leave unclaimed rows untouched and defer this worker for one minute.
      if (result.status === 'rate_limited') {
        this.sendNotBefore = Date.now() + 60_000;
        break;
      }
    }
    return { claimed, accepted, pending, failed };
  }

  /** Only include the immutable shipment associated with this exact dispatch
   * event. Never send another order's code or truncate a carrier identifier. */
  private async shipmentTrackingCode(eventId: string, orderId: string, trackingCutoff: number, later = false): Promise<string | null> {
    const event = await this.prisma.outboxEvent.findUnique({
      where: { id: eventId },
      select: { topic: true, aggregateType: true, aggregateId: true, payload: true, createdAt: true },
    });
    if (!event || event.topic !== (later ? 'SHIPMENT_TRACKING_REGISTERED' : 'SHIPMENT_DISPATCHED') || event.aggregateType !== 'order' ||
        event.aggregateId !== orderId || event.createdAt.getTime() < trackingCutoff || !event.payload || typeof event.payload !== 'object' ||
        Array.isArray(event.payload) || typeof event.payload.shipmentId !== 'string' || (!later && event.payload.trackingDeferred === true)) return null;
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: event.payload.shipmentId, orderId, ...(later ? { handoffProofReference: { not: null } } : {}) },
      select: { trackingCode: true },
    });
    const trackingCode = shipment?.trackingCode;
    return typeof trackingCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{3,24}$/u.test(trackingCode)
      ? trackingCode : null;
  }

  private async currentOptionalTemplate(kind: OutboxEffectKind): Promise<number | undefined> {
    const snapshot = await this.templates?.resolveOptionalStatuses?.();
    return snapshot ? snapshot[this.purpose(kind)] : this.templateId(kind);
  }

  private async currentStatusEvidence(eventId: string, orderId: string, kind: OutboxEffectKind, cutoff: number,
    order: { status: string; fulfillment: { id: string; status: string } | null }): Promise<boolean> {
    const event = await this.prisma.outboxEvent.findUnique({
      where: { id: eventId },
      select: { topic: true, aggregateType: true, aggregateId: true, payload: true, createdAt: true },
    });
    const expected = kind === OutboxEffectKind.CUSTOMER_ORDER_CANCELLED ? 'ORDER_CANCELLED'
      : kind === OutboxEffectKind.CUSTOMER_ORDER_EXPIRED ? 'ORDER_EXPIRED' : 'ORDER_READY_TO_SHIP';
    if (!event || event.topic !== expected || event.aggregateType !== 'order' || event.aggregateId !== orderId ||
        !Number.isFinite(cutoff) || event.createdAt.getTime() < cutoff) return false;
    if (kind !== OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP) return order.status === 'CANCELLED';
    // Only currently-ready orders; already dispatched/delivered/returned or
    // cancelled records must never receive a newly queued ready notification.
    if (!((order.status === 'PAID' || order.status === 'CREDIT_APPROVED') &&
      order.fulfillment?.status === 'READY_TO_SHIP' &&
      !!event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload) &&
      event.payload.fulfillmentId === order.fulfillment.id)) return false;
    const settled = order.status === 'PAID' ? await this.prisma.payment.findMany({
      where: { orderId, status: { in: ['PAID', 'PARTIALLY_REFUNDED'] } },
      select: { id: true }, take: 1,
    }) : [];
    return hasFulfillmentFinancialProof(this.prisma, orderId, order.status, settled);
  }

  private async templateId(kind: OutboxEffectKind): Promise<number | undefined> {
    if (kind === OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED) return this.templates?.resolve('door_quote_approved');
    if (this.templates) return this.templates.resolve(this.purpose(kind));
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_CANCELLED) return this.config.get('SMS_IR_ORDER_CANCELLED_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_EXPIRED) return this.config.get('SMS_IR_ORDER_EXPIRED_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP) return this.config.get('SMS_IR_ORDER_READY_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_PAID) return this.config.get('SMS_IR_ORDER_PAID_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED) return this.config.get('SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED) return this.config.get('SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID', { infer: true });
    return this.config.get('SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID', { infer: true });
  }

  private purpose(kind: OutboxEffectKind): SmsPurpose {
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_CANCELLED) return 'order_cancelled';
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_EXPIRED) return 'order_expired';
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_READY_TO_SHIP) return 'order_ready';
    if (kind === OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED) return 'door_quote_approved';
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_PAID) return 'order_paid';
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_TRACKING_REGISTERED) return 'shipment_tracking';
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED) return 'shipment_dispatched';
    return 'shipment_delivered';
  }

  private deliveryCutoff(): number {
    if (this.config.get('SMS_IR_DELIVERY_REPORT_ENABLED', { infer: true }) !== true || !this.provider.getDeliveryReport) return NaN;
    const raw = this.config.get('SMS_IR_DELIVERY_REPORT_FROM', { infer: true });
    return typeof raw === 'string' ? Date.parse(raw) : NaN;
  }

  /** Reuses the established worker pass; global PostgreSQL lease bounds all
   * replicas to five read-only GETs per minute, plus per-message exponential
   * delay. No provider call within a DB transaction. */
  async reconcileDeliveryBatch(): Promise<{ checked: number; reported: number }> {
    const now = new Date();
    const cutoff = this.deliveryCutoff();
    if (!Number.isFinite(cutoff) || cutoff > now.getTime() || now.getTime() < this.reportPollNotBefore)
      return { checked: 0, reported: 0 };
    this.reportPollNotBefore = now.getTime() + 60_000;
    const lease = await this.prisma.smsDeliveryPollLease.updateMany({
      where: { id: DELIVERY_LEASE_ID, nextPollAt: { lte: now } },
      data: { nextPollAt: new Date(now.getTime() + 60_000) },
    });
    if (lease.count !== 1) return { checked: 0, reported: 0 };
    const candidates = await this.prisma.outboxEffect.findMany({
      where: { status: OutboxEffectStatus.COMPLETED, lastResultCode: 'accepted', providerMessageId: { not: null },
        lastAttemptAt: { gte: new Date(cutoff) }, smsDeliveryNextCheckAt: { lte: now },
        smsDeliveryCheckCount: { lt: MAX_ATTEMPTS },
        smsDeliveryState: { in: ['accepted', 'unknown', 'telecom_processing', 'carrier_received'] } },
      orderBy: [{ smsDeliveryNextCheckAt: 'asc' }, { id: 'asc' }], take: 5,
      select: { id: true, providerMessageId: true, lastAttemptAt: true, smsDeliveryCheckCount: true, smsDeliveryState: true },
    });
    let checked = 0; let reported = 0;
    for (const effect of candidates) {
      if (!effect.providerMessageId || !effect.lastAttemptAt || !effect.smsDeliveryState) continue;
      const count = effect.smsDeliveryCheckCount + 1;
      const retryDelay = Math.min(6 * 60 * 60_000, 5 * 60_000 * 2 ** (count - 1));
      const nextCheckAt = count < MAX_ATTEMPTS ? new Date(Date.now() + retryDelay) : null;
      const previous = effect.smsDeliveryState;
      // Consume one due read before the external request. A crash cannot cause
      // immediate retries; no send status/id or original attempts are modified.
      const claim = await this.prisma.outboxEffect.updateMany({
        where: { id: effect.id, status: OutboxEffectStatus.COMPLETED, lastResultCode: 'accepted',
          providerMessageId: effect.providerMessageId, smsDeliveryCheckCount: effect.smsDeliveryCheckCount,
          smsDeliveryNextCheckAt: { lte: now } },
        data: { smsDeliveryCheckCount: count, smsDeliveryCheckedAt: new Date(), smsDeliveryNextCheckAt: nextCheckAt,
          smsDeliveryState: count === MAX_ATTEMPTS && (previous === 'accepted' || previous === 'telecom_processing') ? 'unknown' : previous },
      });
      if (claim.count !== 1) continue;
      checked++;
      let result: SmsDeliveryReport;
      try { result = await this.provider.getDeliveryReport!(effect.providerMessageId); }
      catch { result = { status: 'unavailable' }; }
      let state = previous === 'accepted' || previous === 'unknown' || (count === MAX_ATTEMPTS && previous === 'telecom_processing') ? 'unknown' : previous;
      // SMS.ir's sendDateTime is documented UNIX seconds. Match against the
      // actual dispatch claim, rejecting recycled/stale report IDs or timings.
      if (result.status === 'reported' && Math.abs(result.sendDateTime * 1_000 - effect.lastAttemptAt.getTime()) <= 10 * 60_000) {
        state = previous === 'carrier_received' && result.state === 'telecom_processing' ? previous : result.state;
        reported++;
      }
      if (count === MAX_ATTEMPTS && (state === 'telecom_processing' || state === 'accepted')) state = 'unknown';
      let next = TERMINAL_RECEIPTS.has(state) ? null : nextCheckAt;
      if (result.status === 'rate_limited' && next)
        next = new Date(Math.max(next.getTime(), Date.now() + 15 * 60_000));
      await this.prisma.outboxEffect.updateMany({
        where: { id: effect.id, status: OutboxEffectStatus.COMPLETED, lastResultCode: 'accepted',
          providerMessageId: effect.providerMessageId, smsDeliveryCheckCount: count },
        data: { smsDeliveryState: state, smsDeliveryNextCheckAt: next },
      });
      if (result.status === 'rate_limited' || result.status === 'unavailable') {
        const deferUntil = new Date(Date.now() + 15 * 60_000);
        this.reportPollNotBefore = deferUntil.getTime();
        await this.prisma.smsDeliveryPollLease.updateMany({
          where: { id: DELIVERY_LEASE_ID, nextPollAt: { lt: deferUntil } }, data: { nextPollAt: deferUntil },
        });
        break;
      }
    }
    return { checked, reported };
  }

  private async record(id: string, attemptCount: number, attemptAt: Date, result: SmsSendResult): Promise<void> {
    // A network failure or upstream 5xx can be post-acceptance; only an explicit
    // rate-limit response is safe to retry automatically.
    const retryable = result.status === 'rate_limited';
    const retry = retryable && attemptCount < MAX_ATTEMPTS;
    const delay = Math.min(15 * 60_000, 1_000 * 2 ** (attemptCount - 1));
    const reportCutoff = result.status === 'accepted' ? this.deliveryCutoff() : NaN;
    const monitor = Number.isFinite(reportCutoff) && reportCutoff <= attemptAt.getTime();
    await this.prisma.outboxEffect.updateMany({
      where: { id, status: OutboxEffectStatus.FAILED, attemptCount },
      data: {
        status: result.status === 'accepted' ? OutboxEffectStatus.COMPLETED : retry ? OutboxEffectStatus.PENDING : OutboxEffectStatus.FAILED,
        nextAttemptAt: retry ? new Date(Date.now() + delay) : undefined,
        lastResultCode: result.status === 'rejected' ? `rejected_${result.reason}` : result.status,
        providerMessageId: result.status === 'accepted' ? result.providerMessageId : undefined,
        ...(monitor ? { smsDeliveryState: 'accepted', smsDeliveryNextCheckAt: new Date(Date.now() + 2 * 60_000) } : {}),
      },
    });
  }
}
