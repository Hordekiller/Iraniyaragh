import { aggregateMarketingReports, marketingReportEnabled } from './newsletter-sms-report';
import { NewsletterDeliveryService, newsletterSmsText } from './newsletter-delivery.service';
import { newsletterCampaignCutoff } from './newsletter-sms-guard';
import { newsletterSmsPolicy } from './newsletter-policy';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { InboxCampaign } from '@prisma/client';
import type { InboxCampaignInput, InboxCampaignView } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';

const invalid = () => new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Specify a title, text and a future campaign window.' });
const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Reload the current campaign.' });
const batchSize = 200;

function iso(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) throw invalid();
  return date;
}

function view(row: InboxCampaign, counts: { submitted: number; failed: number; unknown: number; suppressed: number } = { submitted: 0, failed: 0, unknown: 0, suppressed: 0 }): InboxCampaignView {
  return {
    id: row.id, title: row.title, body: row.body, version: row.version, delivered: row.delivered,
    startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
    cancelledAt: row.cancelledAt?.toISOString() ?? null, completedAt: row.completedAt?.toISOString() ?? null,
    channel: row.channel ?? 'IN_APP', segment: row.segment ?? 'ALL', maxRecipients: row.maxRecipients ?? null, budgetIrr: row.budgetIrr ?? null, ...counts,
  };
}

@Injectable()
export class InboxCampaignsService {
  constructor(private readonly prisma: PrismaService, private readonly records: CatalogIdempotencyService, private readonly audit: AuditLogService, @Optional() private readonly newsletter?: NewsletterDeliveryService) {}

  async consent(userId: string) {
    const row = await this.prisma.inboxCampaignConsent.findUnique({ where: { userId }, select: { optedInAt: true } });
    return { enabled: Boolean(row?.optedInAt) };
  }

  setConsent(userId: string, enabled: boolean, key: string) {
    return this.records.run({ actorId: userId, scope: 'inboxCampaigns.consent', payload: { enabled }, key,
      execute: async tx => {
        const current = await tx.inboxCampaignConsent.findUnique({ where: { userId } });
        if (Boolean(current?.optedInAt) !== enabled) {
          const optedInAt = enabled ? new Date() : null;
          await tx.inboxCampaignConsent.upsert({ where: { userId }, create: { userId, optedInAt }, update: { optedInAt } });
          await this.audit.record({ actorId: userId, requestId: getRequestId(), action: 'inbox_campaign.consent.updated',
            entityType: 'InboxCampaignConsent', entityId: userId, after: { enabled } }, tx);
        }
        return { response: { enabled } };
      } });
  }

  async list() {
    const rows = await this.prisma.inboxCampaign.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50 });
    const smsRows = rows.filter(row => row.channel === 'SMS');
    const grouped = smsRows.length ? await this.prisma.newsletterDelivery.groupBy({
      by: ['campaignId', 'status'], where: { campaignId: { in: smsRows.map(row => row.id) } }, _count: { _all: true },
    }) : [];
    const reportRows = await aggregateMarketingReports(this.prisma, smsRows.map(row => row.id));
    return rows.map(row => {
      const count = (status: 'SUBMITTED' | 'FAILED' | 'UNKNOWN' | 'SUPPRESSED') =>
        grouped.find(entry => entry.campaignId === row.id && entry.status === status)?._count._all ?? 0;
      const result = view(row, { submitted: count('SUBMITTED'), failed: count('FAILED'), unknown: count('UNKNOWN'), suppressed: count('SUPPRESSED') });
      if (row.channel !== 'SMS') return result;
      const evidence = reportRows.find(report => report.campaignId === row.id);
      return { ...result, reportEnabled: marketingReportEnabled() && Boolean(newsletterSmsPolicy()),
        handsetDelivered: evidence?.handsetDelivered ?? 0, handsetNotDelivered: evidence?.handsetNotDelivered ?? 0,
        carrierPending: evidence?.carrierPending ?? 0, reportUnknown: evidence?.reportUnknown ?? count('SUBMITTED'),
        providerCostCount: evidence?.providerCostCount ?? 0, providerCostTotal: evidence?.providerCostTotal ?? null };

    });
  }

  schedule(actorId: string, key: string, input: InboxCampaignInput) {
    const title = input.title.trim();
    const body = input.body.trim();
    const startsAt = iso(input.startsAt);
    const endsAt = iso(input.endsAt);
    if (!title || !body || /\p{Cc}/u.test(title) || /[\p{Cc}]/u.test(body.replaceAll('\n', '')) || endsAt <= startsAt) throw invalid();
    const channel = input.channel ?? 'IN_APP';
    const segment = input.segment ?? 'ALL';
    if (!['IN_APP', 'SMS'].includes(channel) || !['ALL', 'WITH_PREVIOUS_PAID_ORDER', 'WITHOUT_PREVIOUS_PAID_ORDER'].includes(segment)) throw invalid();
    let extra: Pick<InboxCampaignInput, 'channel' | 'segment' | 'maxRecipients' | 'budgetIrr'> = {};
    if (channel === 'SMS') {
      const policy = newsletterSmsPolicy();
      if (!policy || !newsletterCampaignCutoff()) throw new ConflictException({ code: 'CONFLICT', message: 'The newsletter SMS campaign channel has not been independently commissioned.' });
      const { maxRecipients, budgetIrr } = input;
      if (!Number.isSafeInteger(maxRecipients) || !Number.isSafeInteger(budgetIrr) || !maxRecipients || !budgetIrr
        || maxRecipients < 1 || maxRecipients > policy.maxRecipients || budgetIrr < maxRecipients * policy.maxCostPerSendIrr || budgetIrr > 1_000_000_000
        || endsAt.getTime() - startsAt.getTime() > 7 * 86_400_000) throw invalid();
      try { newsletterSmsText(body); } catch { throw invalid(); }
      extra = { channel, segment, maxRecipients, budgetIrr };
    } else {
      if (input.maxRecipients != null || input.budgetIrr != null) throw invalid();
      if (input.channel !== undefined || input.segment !== undefined) extra = { channel, segment };
    }
    const payload = { title, body, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), ...extra };
    return this.records.run({ actorId, scope: 'inboxCampaigns.schedule', payload, key, execute: async tx => {
      if (startsAt <= new Date()) throw invalid();
      if (channel === 'SMS' && (!newsletterSmsPolicy() || !newsletterCampaignCutoff()))
        throw new ConflictException({ code: 'CONFLICT', message: 'The newsletter SMS campaign channel is paused.' });
      const row = await tx.inboxCampaign.create({ data: { title, body, startsAt, endsAt, ...extra } });
      await this.audit.record({ actorId, requestId: getRequestId(), action: 'inbox_campaign.scheduled',
        entityType: 'InboxCampaign', entityId: row.id, after: { startsAt: payload.startsAt, endsAt: payload.endsAt, channel, segment, ...(extra.budgetIrr ? { budgetIrr: extra.budgetIrr, maxRecipients: extra.maxRecipients } : {}) } }, tx);
      return { response: view(row) };
    } });
  }

  cancel(actorId: string, id: string, expectedVersion: number, key: string) {
    return this.records.run({ actorId, scope: 'inboxCampaigns.cancel', payload: { id, expectedVersion }, key, execute: async tx => {
      if (!/^[A-Za-z0-9_-]{1,64}$/u.test(id)) throw new NotFoundException();
      const row = await tx.inboxCampaign.findUnique({ where: { id } });
      if (!row) throw new NotFoundException();
      if (row.version !== expectedVersion) throw stale();
      if (row.cancelledAt || row.completedAt || row.endsAt <= new Date()) {
        throw new ConflictException({ code: 'CONFLICT', message: 'This campaign can no longer be cancelled.' });
      }
      const { count } = await tx.inboxCampaign.updateMany({
        where: { id, version: expectedVersion, cancelledAt: null, completedAt: null },
        data: { cancelledAt: new Date(), version: { increment: 1 } },
      });
      if (!count) throw stale();
      await this.audit.record({ actorId, requestId: getRequestId(), action: 'inbox_campaign.cancelled',
        entityType: 'InboxCampaign', entityId: id, after: { version: expectedVersion + 1 } }, tx);
      return { response: view(await tx.inboxCampaign.findUniqueOrThrow({ where: { id } })) };
    } });
  }

  async dispatch(now = new Date()) {
    let delivered = 0;
    for (let group = 0; group < 5; group += 1) {
      const count = await this.deliverBatch(now);
      if (count === null) break;
      delivered += count;
    }
    await this.newsletter?.dispatch(now);
    return delivered;
  }

  private deliverBatch(now: Date) {
    return withSerializableRetry({
      isContention: isPrismaTransactionConflict,
      conflictMessage: 'Campaign state changed during delivery.',
      operation: () => this.prisma.$transaction(async tx => {
        const [campaign] = await tx.$queryRaw<InboxCampaign[]>`
          SELECT * FROM "InboxCampaign" WHERE channel::text = 'IN_APP' AND "cancelledAt" IS NULL AND "completedAt" IS NULL
            AND "startsAt" <= ${now} AND "endsAt" > GREATEST(${now}, clock_timestamp())
          ORDER BY "startsAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!campaign) return null;
        const recipients = await tx.$queryRaw<{ userId: string }[]>`
          SELECT opt."userId"
          FROM "InboxCampaignConsent" opt
          JOIN "User" u ON u.id = opt."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
          JOIN "Customer" a ON a."userId" = u.id AND a.status::text = 'ACTIVE'
          WHERE opt."userId" > ${campaign.lastUserId ?? ''} AND opt."optedInAt" < ${campaign.startsAt}
            AND (${campaign.segment ?? 'ALL'} = 'ALL' OR
              (${campaign.segment ?? 'ALL'} = 'WITH_PREVIOUS_PAID_ORDER') = EXISTS (
                SELECT 1 FROM "Order" o WHERE o."customerId" = a.id AND o.status::text = 'PAID' AND o."createdAt" < ${campaign.startsAt}
              ))
          ORDER BY opt."userId" LIMIT ${batchSize}`;
        const { count } = recipients.length ? await tx.inAppNotification.createMany({
          data: recipients.map(({ userId }) => ({ userId, audience: 'CUSTOMER', kind: 'COMMERCE_CAMPAIGN',
            title: campaign.title, body: campaign.body, dedupKey: `inbox-campaign:${campaign.id}` })),
          skipDuplicates: true,
        }) : { count: 0 };
        await tx.inboxCampaign.update({ where: { id: campaign.id }, data: {
          delivered: { increment: count }, lastUserId: recipients.at(-1)?.userId ?? campaign.lastUserId,
          ...(recipients.length < batchSize ? { completedAt: now, version: { increment: 1 } } : {}),
        } });
        return count;
      }, { isolationLevel: 'Serializable' }),
    });
  }
}
