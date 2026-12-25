import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OutboxEffectKind, OutboxEffectStatus } from '@prisma/client';
import type { EnvironmentVariables } from '../../config/environment';
import { PrismaService } from '../../database/prisma.service';
import { SMS_PROVIDER, SMS_TEMPLATE_RESOLVER, type SmsProvider, type SmsSendResult, type SmsTemplateResolver, type SmsPurpose } from './sms-provider';

const KINDS = [
  OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED,
  OutboxEffectKind.CUSTOMER_ORDER_PAID,
  OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED,
  OutboxEffectKind.CUSTOMER_SHIPMENT_DELIVERED,
] as const;
const MAX_ATTEMPTS = 8;
function validTemplateId(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 9_999_999_999;
}

@Injectable()
export class CustomerSmsDeliveryService {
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
    const candidates = await this.prisma.outboxEffect.findMany({
      where: { kind: { in: [...KINDS] }, status: OutboxEffectStatus.PENDING, nextAttemptAt: { lte: now } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 25,
      select: { id: true, eventId: true, kind: true, subjectId: true, attemptCount: true },
    });
    let claimed = 0;
    let accepted = 0;
    let pending = 0;
    let failed = 0;
    for (const effect of candidates) {
      const attemptCount = effect.attemptCount + 1;
      const claim = await this.prisma.outboxEffect.updateMany({
        where: { id: effect.id, status: OutboxEffectStatus.PENDING, attemptCount: effect.attemptCount },
        data: {
          status: OutboxEffectStatus.FAILED, attemptCount, lastAttemptAt: new Date(),
          lastResultCode: 'CLAIMED_UNCERTAIN',
        },
      });
      if (claim.count !== 1) continue;
      claimed++;
      let templateId = await this.templateId(effect.kind);
      let purpose: SmsPurpose = this.purpose(effect.kind);
      const order = await this.prisma.order.findUnique({
        where: { id: effect.subjectId },
        select: { number: true, customer: { select: { mobile: true } } },
      });
      if (!order || !validTemplateId(templateId) || order.number.length > 25) {
        await this.record(effect.id, attemptCount, { status: 'rejected', reason: 'invalid_request' });
        failed++;
        continue;
      }
      const parameters: Record<string, string> = { Order: order.number };
      const trackingFrom = effect.kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED &&
          this.config.get('SMS_IR_SHIPMENT_TRACKING_ENABLED', { infer: true }) === true
        ? this.config.get('SMS_IR_SHIPMENT_TRACKING_FROM', { infer: true }) : undefined;
      const trackingCutoff = typeof trackingFrom === 'string' ? Date.parse(trackingFrom) : NaN;
      if (Number.isFinite(trackingCutoff) && trackingCutoff <= now.getTime()) {
        const trackingTemplate = this.templates
          ? await this.templates.resolve('shipment_tracking')
          : this.config.get('SMS_IR_SHIPMENT_TRACKING_TEMPLATE_ID', { infer: true });
        if (validTemplateId(trackingTemplate) && trackingTemplate !== templateId) {
          const tracking = await this.shipmentTrackingCode(effect.eventId, effect.subjectId, trackingCutoff);
          if (tracking !== null) {
            templateId = trackingTemplate;
            purpose = 'shipment_tracking';
            parameters.Tracking = tracking;
          }
        }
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
      await this.record(effect.id, attemptCount, result);
      if (result.status === 'accepted') accepted++;
      else if (result.status === 'rate_limited' && attemptCount < MAX_ATTEMPTS) pending++;
      else failed++;
    }
    return { claimed, accepted, pending, failed };
  }

  /** Only include the immutable shipment associated with this exact dispatch
   * event. Never send another order's code or truncate a carrier identifier. */
  private async shipmentTrackingCode(eventId: string, orderId: string, trackingCutoff: number): Promise<string | null> {
    const event = await this.prisma.outboxEvent.findUnique({
      where: { id: eventId },
      select: { topic: true, aggregateType: true, aggregateId: true, payload: true, createdAt: true },
    });
    if (!event || event.topic !== 'SHIPMENT_DISPATCHED' || event.aggregateType !== 'order' ||
        event.aggregateId !== orderId || event.createdAt.getTime() < trackingCutoff || !event.payload || typeof event.payload !== 'object' ||
        Array.isArray(event.payload) || typeof event.payload.shipmentId !== 'string') return null;
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: event.payload.shipmentId, orderId },
      select: { trackingCode: true },
    });
    const trackingCode = shipment?.trackingCode;
    return typeof trackingCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{3,24}$/u.test(trackingCode)
      ? trackingCode : null;
  }

  private async templateId(kind: OutboxEffectKind): Promise<number | undefined> {
    if (kind === OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED) return this.templates?.resolve('door_quote_approved');
    if (this.templates) return this.templates.resolve(this.purpose(kind));
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_PAID) return this.config.get('SMS_IR_ORDER_PAID_TEMPLATE_ID', { infer: true });
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED) return this.config.get('SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID', { infer: true });
    return this.config.get('SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID', { infer: true });
  }

  private purpose(kind: OutboxEffectKind): 'door_quote_approved' | 'order_paid' | 'shipment_dispatched' | 'shipment_delivered' {
    if (kind === OutboxEffectKind.CUSTOMER_DOOR_QUOTE_APPROVED) return 'door_quote_approved';
    if (kind === OutboxEffectKind.CUSTOMER_ORDER_PAID) return 'order_paid';
    if (kind === OutboxEffectKind.CUSTOMER_SHIPMENT_DISPATCHED) return 'shipment_dispatched';
    return 'shipment_delivered';
  }

  private async record(id: string, attemptCount: number, result: SmsSendResult): Promise<void> {
    // A network failure or upstream 5xx can be post-acceptance; only an explicit
    // rate-limit response is safe to retry automatically.
    const retryable = result.status === 'rate_limited';
    const retry = retryable && attemptCount < MAX_ATTEMPTS;
    const delay = Math.min(15 * 60_000, 1_000 * 2 ** (attemptCount - 1));
    await this.prisma.outboxEffect.updateMany({
      where: { id, status: OutboxEffectStatus.FAILED, attemptCount },
      data: {
        status: result.status === 'accepted' ? OutboxEffectStatus.COMPLETED : retry ? OutboxEffectStatus.PENDING : OutboxEffectStatus.FAILED,
        nextAttemptAt: retry ? new Date(Date.now() + delay) : undefined,
        lastResultCode: result.status === 'rejected' ? `rejected_${result.reason}` : result.status,
        providerMessageId: result.status === 'accepted' ? result.providerMessageId : undefined,
      },
    });
  }
}
