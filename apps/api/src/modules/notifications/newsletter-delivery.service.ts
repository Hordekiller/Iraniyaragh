import { randomBytes } from 'node:crypto';
import { newsletterUnsubscribeTokenHash } from './newsletter-unsubscribe.service';
import { Injectable } from '@nestjs/common';
import type { InboxCampaign, NewsletterDelivery, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { isPrismaTransactionConflict, withSerializableRetry } from '../../common/serializable-retry';
import { NEWSLETTER_CONSENT_VERSION, NEWSLETTER_SMS_FOOTER, NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH, NEWSLETTER_SMS_MAX_BODY_LENGTH, NEWSLETTER_UNSUBSCRIBE_TOKEN_LENGTH, newsletterSmsPolicy, type NewsletterSmsPolicy } from './newsletter-policy';
import { NewsletterSmsProvider } from './newsletter-sms.provider';
import { automaticAlertSource, newsletterAutomaticAlertCutoff, newsletterCampaignCutoff, newsletterSmsSendWindow } from './newsletter-sms-guard';
import { newsletterWelcomeSmsApproved, readNewsletterWelcomeSmsText } from './newsletter-welcome-coupon';
import { readReviewInvitationSmsText } from './review-invitation';
import { REVIEW_INVITATION_SOURCE_PREFIX, reviewInvitationCutoff, reviewInvitationReadiness } from './review-invitation-policy';
import { marketingReportEnabled, reconcileMarketingReports } from './newsletter-sms-report';

type SmsCandidate = { userId: string; sourceKey: string; text: string; cartUpdatedAt?: Date; watchCreatedAt?: Date };
type Eligible = { userId: string; version: number; mobile: string };
const expiredClaimMs = 2 * 60_000;

export function newsletterSmsText(text: string): string {
  const body = text.trim();
  if (!body || /\p{Cc}/u.test(body.replaceAll('\n', '')) || body.length > NEWSLETTER_SMS_MAX_BODY_LENGTH
      || body.length + NEWSLETTER_SMS_FOOTER.length + NEWSLETTER_UNSUBSCRIBE_TOKEN_LENGTH > NEWSLETTER_SMS_MAX_TRANSMITTED_LENGTH) {
    throw new Error('Newsletter SMS text exceeds approved limits.');
  }
  return body;
}

export function composeNewsletterSms(text: string, token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) throw new Error('Missing newsletter opt-out token.');
  return newsletterSmsText(text) + NEWSLETTER_SMS_FOOTER + token;
}

@Injectable()
export class NewsletterDeliveryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Called inside CommerceAlertsService's existing atomic projection; no network call. */
  async queueAlerts(tx: Prisma.TransactionClient, candidates: SmsCandidate[], now: Date): Promise<void> {
    const cutoff = newsletterAutomaticAlertCutoff(now);
    if (!newsletterSmsPolicy() || !cutoff || !candidates.length) return;
    const eligible = await this.eligible(tx, candidates.map(row => row.userId));
    const byUser = new Map(eligible.map(row => [row.userId, row]));
    const data = candidates.flatMap(candidate => {
      const consent = byUser.get(candidate.userId);
      if (!consent) return [];
      // A delayed projection must not turn pre-consent cart activity into a new SMS.
      if (!automaticAlertSource(candidate.sourceKey)) return [];
      const activity = candidate.sourceKey.startsWith('commerce-cart:') ? candidate.cartUpdatedAt : candidate.watchCreatedAt;
      if (!(activity && activity > consent.optedInAt && activity >= cutoff && activity <= now)) return [];
      return [{ userId: candidate.userId, channel: 'SMS' as const, sourceKey: candidate.sourceKey,
        consentGeneration: consent.version, content: newsletterSmsText(candidate.text),
        expiresAt: new Date(now.getTime() + 60 * 60_000) }];
    });
    if (data.length) await tx.newsletterDelivery.createMany({ data, skipDuplicates: true });
  }

  async suppressWatch(tx: Prisma.TransactionClient, userId: string, variantId: string, kind: 'STOCK' | 'PRICE'): Promise<void> {
    await tx.newsletterDelivery.updateMany({
      where: { userId, channel: 'SMS', status: 'PENDING', sourceKey: { startsWith: `commerce-watch:${kind}:${variantId}:` } },
      data: { status: 'SUPPRESSED', completedAt: new Date(), resultReason: 'SOURCE_CHANGED' },
    });
  }

  /** A single marketing queue shares the existing campaign and commerce alert scheduler. */
  async dispatch(now = new Date()): Promise<void> {
    // A process crash after dispatch has an unknown outcome, never replay.
    await this.prisma.newsletterDelivery.updateMany({
      where: { status: 'DISPATCHING', claimedAt: { lte: new Date(now.getTime() - expiredClaimMs) } },
      data: { status: 'UNKNOWN', completedAt: now, resultReason: 'PROVIDER_RESULT_UNKNOWN' },
    });
    await this.prisma.newsletterDelivery.updateMany({
      where: { status: 'PENDING', OR: [{ expiresAt: { lte: now } }, { campaign: { cancelledAt: { not: null } } }] },
      data: { status: 'SUPPRESSED', completedAt: now, resultReason: 'EXPIRED_OR_CANCELLED' },
    });
    const policy = newsletterSmsPolicy();
    if (policy && newsletterSmsSendWindow(now)) {
      const cutoff = newsletterCampaignCutoff(now);
      if (cutoff) await this.enqueueCampaign(policy, now, cutoff);
      // Keep the shared commerce-maintenance worker responsive; one slow provider
      // cannot hold the existing OTP, transactional SMS or payment workers.
      for (let i = 0; i < 3; i += 1) {
        const claim = await this.claim(policy, now);
        if (!claim) break;
        if (claim === 'suppressed') continue;
        // A suspended worker must not dispatch a stale claim after its lease expired.
        // Recheck the recorded claim; external network I/O never runs in the database transaction.
        const activeClaim = await this.prisma.newsletterDelivery.findFirst({ where: { id: claim.row.id, status: 'DISPATCHING',
          claimedAt: { gt: new Date(Date.now() - expiredClaimMs) } }, select: { id: true } });
        if (!activeClaim) continue;
        const provider = new NewsletterSmsProvider(policy);
        const result = await provider.send(claim.mobile, composeNewsletterSms(claim.text, claim.unsubscribeToken));
        if (result.status === 'DEFERRED') {
          // The provider adapter guarantees no fetch was attempted for this
          // outcome. Re-open only our exact still-active claim and erase only
          // its unsent reservation/token. Next claim repeats consent/source/
          // frequency/budget checks; UNKNOWN and attempted sends never replay.
          await this.prisma.newsletterDelivery.updateMany({
            where: { id: claim.row.id, status: 'DISPATCHING', claimedAt: claim.row.claimedAt },
            data: { status: 'PENDING', claimedAt: null, estimatedMaxCostIrr: null, unsubscribeTokenHash: null },
          });
          break;
        }
        const completedAt = new Date();
        if (result.status === 'SUBMITTED' && marketingReportEnabled()) {
          await this.prisma.$executeRaw`UPDATE "NewsletterDelivery" SET status='SUBMITTED',
            "completedAt"=${completedAt}, "providerMessageId"=${result.providerMessageId},
            "providerPackId"=${result.providerPackId}, "reportState"='accepted', "reportLineNumber"=${BigInt(policy.lineNumber)},
            "reportNextCheckAt"=${new Date(completedAt.getTime()+120_000)}
            WHERE id=${claim.row.id} AND status='DISPATCHING'`;
        } else await this.prisma.newsletterDelivery.updateMany({
          where: { id: claim.row.id, status: 'DISPATCHING' },
          data: result.status === 'SUBMITTED'
            ? { status: result.status, completedAt, providerMessageId: result.providerMessageId, providerPackId: result.providerPackId }
            : { status: result.status, completedAt, resultReason: result.reason },
        });
        // An uncertain/auth/provider failure stops this pass; no blind retry.
        if (result.status === 'UNKNOWN' || result.status === 'FAILED' && result.reason === 'REJECTED') break;
      }
    }
    await this.prisma.$executeRaw`
      UPDATE "InboxCampaign" c SET "completedAt" = ${now}, version = version + 1
      WHERE c.channel::text = 'SMS' AND c."completedAt" IS NULL AND c."cancelledAt" IS NULL
        AND (c."audienceCompletedAt" IS NOT NULL OR c."endsAt" <= ${now})
        AND NOT EXISTS (SELECT 1 FROM "NewsletterDelivery" d WHERE d."campaignId" = c.id AND d.status::text IN ('PENDING','DISPATCHING'))`;
    if (policy && marketingReportEnabled()) await reconcileMarketingReports(this.prisma, policy, new Date());
  }

  private eligible(tx: Prisma.TransactionClient, ids: string[]) {
    if (!ids.length) return Promise.resolve([]);
    return tx.$queryRaw<(Eligible & { optedInAt: Date })[]>`
      SELECT n."userId", n.version, n."optedInAt", u.mobile
      FROM "NewsletterConsent" n
      JOIN "User" u ON u.id = n."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
      JOIN "Customer" c ON c."userId" = u.id AND c.status::text = 'ACTIVE'
      WHERE n."userId" = ANY(${ids}::text[]) AND n.channel::text = 'SMS'
        AND n."optedInAt" IS NOT NULL AND n."consentVersion" = ${NEWSLETTER_CONSENT_VERSION}
        AND u."isMobileVerified" AND u.mobile = c.mobile AND u.mobile ~ '^[+]989[0-9]{9}$'
        AND n."verifiedAt" = u."mobileVerifiedAt"`;
  }

  private enqueueCampaign(policy: NewsletterSmsPolicy, now: Date, cutoff: Date) {
    return withSerializableRetry({
      isContention: isPrismaTransactionConflict,
      conflictMessage: 'Newsletter audience changed during scheduling.',
      operation: () => this.prisma.$transaction(async tx => {
        const [campaign] = await tx.$queryRaw<InboxCampaign[]>`
          SELECT * FROM "InboxCampaign" WHERE channel::text = 'SMS' AND "audienceCompletedAt" IS NULL
            AND "cancelledAt" IS NULL AND "completedAt" IS NULL AND "createdAt" >= (${cutoff}::timestamptz AT TIME ZONE 'UTC') AND "startsAt" >= (${cutoff}::timestamptz AT TIME ZONE 'UTC')
            AND "startsAt" <= (${now}::timestamptz AT TIME ZONE 'UTC') AND "endsAt" > GREATEST(${now}::timestamptz AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC')
          ORDER BY "startsAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!campaign) return;
        const count = await tx.newsletterDelivery.count({ where: { campaignId: campaign.id } });
        const remaining = Math.min(policy.maxRecipients, campaign.maxRecipients ?? 0,
          Math.floor((campaign.budgetIrr ?? 0) / policy.maxCostPerSendIrr)) - count;
        if (remaining <= 0) {
          await tx.inboxCampaign.update({ where: { id: campaign.id }, data: { audienceCompletedAt: now } });
          return;
        }
        const limit = Math.min(remaining, 100);
        const rows = await tx.$queryRaw<Eligible[]>`
          SELECT n."userId", n.version, u.mobile
          FROM "NewsletterConsent" n
          JOIN "User" u ON u.id = n."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
          JOIN "Customer" a ON a."userId" = u.id AND a.status::text = 'ACTIVE'
          WHERE n.channel::text = 'SMS' AND n."consentVersion" = ${NEWSLETTER_CONSENT_VERSION}
            AND n."userId" > ${campaign.lastUserId ?? ''} AND n."optedInAt" < (${campaign.startsAt}::timestamptz AT TIME ZONE 'UTC')
            AND u."isMobileVerified" AND u.mobile = a.mobile AND u.mobile ~ '^[+]989[0-9]{9}$' AND n."verifiedAt" = u."mobileVerifiedAt"
            AND (${campaign.segment} = 'ALL' OR
              (${campaign.segment} = 'WITH_PREVIOUS_PAID_ORDER') = EXISTS (
                SELECT 1 FROM "Order" o WHERE o."customerId" = a.id AND o.status::text = 'PAID' AND o."createdAt" < (${campaign.startsAt}::timestamptz AT TIME ZONE 'UTC')
              ))
          ORDER BY n."userId" LIMIT ${limit}`;
        if (rows.length) await tx.newsletterDelivery.createMany({ skipDuplicates: true, data: rows.map(row => ({
          userId: row.userId, channel: 'SMS', sourceKey: `newsletter-campaign:${campaign.id}`,
          campaignId: campaign.id, consentGeneration: row.version, content: newsletterSmsText(campaign.body), expiresAt: campaign.endsAt,
        })) });
        await tx.inboxCampaign.update({ where: { id: campaign.id }, data: {
          lastUserId: rows.at(-1)?.userId ?? campaign.lastUserId,
          ...(rows.length < limit || rows.length === remaining ? { audienceCompletedAt: now } : {}),
        } });
      }, { isolationLevel: 'Serializable' }),
    });
  }

  /** Reserve cost/frequency/consent atomically before the irreversible provider request.
   * A committed claim is the dispatch boundary: opt-outs after that instant cannot
   * recall a request in flight, but prevent all later claims.
   */
  private claim(policy: NewsletterSmsPolicy, now: Date): Promise<{ row: NewsletterDelivery; mobile: string; unsubscribeToken: string; text: string } | 'suppressed' | null> {
    return withSerializableRetry({
      isContention: isPrismaTransactionConflict,
      conflictMessage: 'Newsletter dispatch state changed.',
      operation: () => this.prisma.$transaction(async tx => {
        // All marketing claims share one transaction-scoped lock. Transactional SMS is separate.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(726951, 21)`;
        if (!newsletterSmsSendWindow(new Date())) return null;
        const campaignCutoff = newsletterCampaignCutoff(now);
        const autoCutoff = newsletterAutomaticAlertCutoff(now);
        const welcomeApproved = newsletterWelcomeSmsApproved();
        const reviewCutoff = reviewInvitationReadiness(process.env, new Date()).ready ? reviewInvitationCutoff() : null;
        const daily = await tx.newsletterDelivery.count({ where: { channel: 'SMS', claimedAt: { gte: new Date(now.getTime() - 86_400_000) } } });
        if (daily >= policy.dailyMaxSends) return null;
        const [row] = await tx.$queryRaw<NewsletterDelivery[]>`
          SELECT * FROM "NewsletterDelivery" WHERE status::text='PENDING' AND channel::text='SMS'
            AND "expiresAt" > GREATEST(${now}::timestamptz AT TIME ZONE 'UTC', clock_timestamp() AT TIME ZONE 'UTC')
            AND (
              (${campaignCutoff}::timestamptz IS NOT NULL AND "campaignId" IS NOT NULL
                AND "sourceKey" = ('newsletter-campaign:' || "campaignId") AND "createdAt" >= (${campaignCutoff}::timestamptz AT TIME ZONE 'UTC'))
              OR (${autoCutoff}::timestamptz IS NOT NULL AND "campaignId" IS NULL AND "createdAt" >= (${autoCutoff}::timestamptz AT TIME ZONE 'UTC')
                AND ("sourceKey" LIKE 'commerce-cart:%' OR "sourceKey" LIKE 'commerce-watch:%'))
              OR (${welcomeApproved} AND "campaignId" IS NULL AND "sourceKey" LIKE 'newsletter-welcome:%')
              OR (${reviewCutoff}::timestamptz IS NOT NULL AND "campaignId" IS NULL
                AND "sourceKey" LIKE (${REVIEW_INVITATION_SOURCE_PREFIX} || '%')
                AND "createdAt" >= (${reviewCutoff}::timestamptz AT TIME ZONE 'UTC'))
            )
          ORDER BY "createdAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!row) return null;
        const suppress = async (reason: string) => {
          await tx.newsletterDelivery.update({ where: { id: row.id }, data: { status: 'SUPPRESSED', completedAt: now, resultReason: reason } });
          return 'suppressed' as const;
        };
        // Serialize against authenticated consent upserts and campaign cancellation.
        await tx.$queryRaw`SELECT "userId" FROM "NewsletterConsent" WHERE "userId"=${row.userId} AND channel::text='SMS' FOR UPDATE`;
        const isWelcome = row.sourceKey.startsWith('newsletter-welcome:');
        const isReviewInvitation = row.sourceKey.startsWith(REVIEW_INVITATION_SOURCE_PREFIX);
        const isAuto = automaticAlertSource(row.sourceKey);
        // Fail closed before any provider operation even if a queued row is
        // malformed, predates activation, or a gate was removed while working.
        if (row.campaignId) {
          if (row.sourceKey !== `newsletter-campaign:${row.campaignId}`) return suppress('SOURCE_CHANGED');
          if (!campaignCutoff || row.createdAt < campaignCutoff) return null;
        } else if (isAuto) {
          if (!autoCutoff || row.createdAt < autoCutoff) return null;
        } else if (isReviewInvitation) {
          if (!reviewCutoff || row.createdAt < reviewCutoff) return null;
        } else if (!isWelcome || !welcomeApproved) return null;
        if (isWelcome || isReviewInvitation) {
          // Keep the identity bound through the committed claim (not merely a stale snapshot).
          await tx.$queryRaw`SELECT u.id FROM "User" u JOIN "Customer" c ON c."userId"=u.id
            WHERE u.id=${row.userId} FOR SHARE OF u, c`;
        }
        const [eligible] = await this.eligible(tx, [row.userId]);
        if (!eligible || eligible.version !== row.consentGeneration) return suppress('CONSENT_REVOKED');
        let text = row.content;
        if (isWelcome) {
          if (row.campaignId) return suppress('SOURCE_CHANGED');
          const claimedNow = new Date();
          if (row.expiresAt <= claimedNow) return suppress('EXPIRED_OR_CANCELLED');
          const welcome = await readNewsletterWelcomeSmsText(tx, row.userId, row.sourceKey, claimedNow);
          if (!welcome) return suppress('SOURCE_CHANGED');
          text = welcome;
        } else if (isReviewInvitation) {
          const invitation = await readReviewInvitationSmsText(tx, row, new Date());
          if (!invitation) return suppress('SOURCE_CHANGED');
          text = newsletterSmsText(invitation);
        } else if (row.campaignId) {
          const [campaign] = await tx.$queryRaw<InboxCampaign[]>`SELECT * FROM "InboxCampaign" WHERE id=${row.campaignId} FOR UPDATE`;
          if (!campaign || !campaignCutoff || campaign.createdAt < campaignCutoff || campaign.startsAt < campaignCutoff || campaign.cancelledAt || campaign.completedAt || campaign.endsAt <= now) return suppress('CAMPAIGN_UNAVAILABLE');
          const used = await tx.newsletterDelivery.aggregate({ where: { campaignId: campaign.id, claimedAt: { not: null } },
            _sum: { estimatedMaxCostIrr: true }, _count: { _all: true } });
          if (used._count._all >= Math.min(policy.maxRecipients, campaign.maxRecipients ?? 0)
              || (used._sum.estimatedMaxCostIrr ?? 0) + policy.maxCostPerSendIrr > (campaign.budgetIrr ?? 0)) return suppress('CAMPAIGN_BUDGET');
        } else if (row.sourceKey.startsWith('commerce-watch:')) {
          const [, kind, variantId] = row.sourceKey.split(':');
          const setting = await tx.commerceAlertSettings.findUnique({ where: { id: 'commerce' }, select: { stockEnabled: true, priceEnabled: true } });
          if (!variantId || !setting || !(kind === 'STOCK' ? setting.stockEnabled : kind === 'PRICE' && setting.priceEnabled)) return suppress('SOURCE_CHANGED');
        } else if (row.sourceKey.startsWith('commerce-cart:')) {
          const [, cartId, version] = row.sourceKey.split(':');
          const [current] = await tx.$queryRaw<{ valid: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM "Cart" cart
              JOIN "Customer" c ON c.id = cart."customerId" AND c."userId" = ${row.userId}
              JOIN "CommerceAlertPreference" opt ON opt."userId" = c."userId" AND opt.cart
              JOIN "CommerceAlertSettings" s ON s.id = 'commerce' AND s."cartDelayMinutes" IS NOT NULL
              WHERE cart.id = ${cartId} AND cart.version::text = ${version}
                AND EXISTS (SELECT 1 FROM "CartItem" item WHERE item."cartId" = cart.id)) AS valid`;
          if (!current?.valid) return suppress('SOURCE_CHANGED');
        }
        const recent = await tx.newsletterDelivery.count({ where: { userId: row.userId, channel: 'SMS',
          claimedAt: { gte: new Date(now.getTime() - policy.minIntervalHours * 3_600_000) } } });
        if (recent) return suppress('FREQUENCY_LIMIT');
        try { text = newsletterSmsText(text); } catch { return suppress('INVALID_CONTENT'); }
        if (!newsletterSmsSendWindow(new Date())) return null;
        const unsubscribeToken = randomBytes(32).toString('base64url');
        const claimed = await tx.newsletterDelivery.update({ where: { id: row.id }, data: {
          status: 'DISPATCHING', claimedAt: now, estimatedMaxCostIrr: policy.maxCostPerSendIrr,
          unsubscribeTokenHash: newsletterUnsubscribeTokenHash(unsubscribeToken),
        } });
        return { row: claimed, mobile: eligible.mobile, unsubscribeToken, text };
      }, { isolationLevel: 'ReadCommitted' }),
    });
  }
}
