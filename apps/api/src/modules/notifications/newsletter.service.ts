import { aggregateAlertReports, marketingReportEnabled } from './newsletter-sms-report';
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { NewsletterAdminStatus, NewsletterChannel, NewsletterConsentInput, NewsletterPreferences, NewsletterStatus, ReviewInvitationConsentInput, ReviewInvitationPreference } from '@iranyaragh/contracts';
import type { NewsletterConsent, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { getRequestId } from '../../common/request-context';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { newsletterCampaignCutoff } from './newsletter-sms-guard';
import { NEWSLETTER_CONSENT_VERSION, newsletterSmsPolicy, newsletterSmsReadiness } from './newsletter-policy';

import { REVIEW_INVITATION_CONSENT_VERSION, reviewInvitationReadiness } from './review-invitation-policy';

import { issueNewsletterWelcomeCoupon, newsletterWelcomeReadiness, newsletterWelcomeSmsApproved, queueNewsletterWelcomeSms, readNewsletterWelcomeOffer } from './newsletter-welcome-coupon';

const canonicalMobile = /^\+989\d{9}$/u;
const canonicalEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
const channels = ['SMS', 'EMAIL'] as const;

type Identity = {
  mobile: string | null; isMobileVerified: boolean; mobileVerifiedAt: Date | null;
  email: string | null; isEmailVerified: boolean; emailVerifiedAt: Date | null;
  mobileMatchesCustomer: boolean;
};
export const newsletterVerifiedIdentity = (identity: Identity, channel: NewsletterChannel): { destination: string; verifiedAt: Date } | null => {
  if (channel === 'SMS') {
    if (identity.mobile && canonicalMobile.test(identity.mobile) && identity.mobileMatchesCustomer && identity.isMobileVerified && identity.mobileVerifiedAt)
      return { destination: identity.mobile, verifiedAt: identity.mobileVerifiedAt };
  } else if (identity.email && canonicalEmail.test(identity.email) && identity.isEmailVerified && identity.emailVerifiedAt) {
    return { destination: identity.email, verifiedAt: identity.emailVerifiedAt };
  }
  return null;
};

export function newsletterConsentIsCurrent(row: Pick<NewsletterConsent, 'optedInAt' | 'verifiedAt' | 'consentVersion'> | undefined, verifiedAt: Date | undefined): boolean {
  return Boolean(row?.optedInAt && verifiedAt && row.verifiedAt?.getTime() === verifiedAt.getTime()
    && row.consentVersion === NEWSLETTER_CONSENT_VERSION);
}

@Injectable()
export class NewsletterService {
  constructor(private readonly prisma: PrismaService, private readonly records: CatalogIdempotencyService, private readonly audit: AuditLogService) {}

  status(): NewsletterStatus {
    // Email provider/verification path is not commissioned; no stub success.
    return { consentVersion: NEWSLETTER_CONSENT_VERSION, channels: { sms: Boolean(newsletterSmsPolicy()), email: false } };
  }

  async identity(userId: string, db: Prisma.TransactionClient = this.prisma): Promise<Identity> {
    const [user, customer] = await Promise.all([
      db.user.findFirst({ where: { id: userId, status: 'ACTIVE', deletedAt: null },
        select: { mobile: true, isMobileVerified: true, mobileVerifiedAt: true, email: true, isEmailVerified: true, emailVerifiedAt: true } }),
      db.customer.findFirst({ where: { userId, status: 'ACTIVE' }, select: { mobile: true } }),
    ]);
    if (!user || !customer) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'An active customer account is required.' });
    return { ...user, mobileMatchesCustomer: user.mobile !== null && customer.mobile === user.mobile };
  }

  async me(userId: string, db?: Prisma.TransactionClient): Promise<NewsletterPreferences> {
    // Read the verified identity, current consent generation and offer in one coherent snapshot.
    if (!db) return this.prisma.$transaction(tx => this.me(userId, tx), { isolationLevel: 'RepeatableRead' });
    const [identity, rows] = await Promise.all([
      this.identity(userId, db), db.newsletterConsent.findMany({ where: { userId } }),
    ]);
    const status = this.status();
    const preference = (channel: NewsletterChannel) => {
      const target = newsletterVerifiedIdentity(identity, channel);
      const current = rows.find(row => row.channel === channel);
      return {
        verified: target !== null,
        available: status.channels[channel === 'SMS' ? 'sms' : 'email'],
        enabled: newsletterConsentIsCurrent(current, target?.verifiedAt),
        generation: current?.version ?? 0,
      };
    };
    const sms = preference('SMS');
    const review = sms.enabled ? await this.reviewInvitationPreference(userId, db) : undefined;
    return { consentVersion: status.consentVersion, channels: { sms, email: preference('EMAIL') },
      ...(review && (review.available || review.enabled) ? { reviewInvitations: review } : {}),
      welcomeCoupon: sms.verified && sms.available ? await readNewsletterWelcomeOffer(db, userId, sms.enabled, new Date()) : null };
  }

  async update(userId: string, input: NewsletterConsentInput, key: string): Promise<NewsletterPreferences> {
    if (!channels.includes(input.channel) || typeof input.enabled !== 'boolean' || typeof input.consentVersion !== 'string') {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid newsletter consent.' });
    }
    if (input.enabled && (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration! < 0 || input.expectedGeneration! > 2147483647))
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A current consent generation is required for opt-in.' });
    if (input.expectedWelcomeOfferRevision !== undefined && (typeof input.expectedWelcomeOfferRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expectedWelcomeOfferRevision)))
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Invalid welcome offer revision.' });
    // Withdrawal is always allowed, including when a policy revision or provider is unavailable.
    if (input.enabled && input.consentVersion !== NEWSLETTER_CONSENT_VERSION)
      throw new ConflictException({ code: 'CONFLICT', message: 'Reload the current newsletter consent policy.' });
    await this.records.run({ actorId: userId, scope: 'newsletter.consent', key, payload: input, execute: async tx => {
      const target = newsletterVerifiedIdentity(await this.identity(userId, tx), input.channel);
      const current = await tx.newsletterConsent.findUnique({ where: { userId_channel: { userId, channel: input.channel } } });
      if (input.enabled && input.expectedGeneration !== (current?.version ?? 0))
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Consent changed. Reload the current preference and explicitly confirm again.' });
      if (input.enabled && (!target || !this.status().channels[input.channel === 'SMS' ? 'sms' : 'email']))
        throw new ConflictException({ code: 'CONFLICT', message: 'This newsletter channel is not ready for this account.' });
      const currentEnabled = newsletterConsentIsCurrent(current ?? undefined, target?.verifiedAt);
      // If the customer saw terms, never silently substitute a changed offer
      // between the preview and the explicit opt-in. Generic newsletter opt-in
      // (including older clients) remains available when no preview was supplied.
      if (input.channel === 'SMS' && input.enabled && !currentEnabled && input.expectedWelcomeOfferRevision) {
        const preview = await readNewsletterWelcomeOffer(tx, userId, false, new Date());
        if (preview?.status !== 'AVAILABLE' || preview.offerRevision !== input.expectedWelcomeOfferRevision)
          throw new ConflictException({ code: 'STALE_VERSION', message: 'The welcome offer changed. Reload the terms and explicitly confirm again.' });
      }
      // Every distinct withdrawal (including an already disabled/no-row state)
      // increments the consent generation. Thus a delayed opt-in obtained
      // before withdrawal cannot grant consent after the idempotency TTL.
      if (!input.enabled || !currentEnabled) {
        const optedInAt = input.enabled ? new Date() : null;
        const verifiedAt = input.enabled ? target!.verifiedAt : current?.verifiedAt ?? null;
        const consentVersion = input.enabled ? NEWSLETTER_CONSENT_VERSION : current?.consentVersion ?? NEWSLETTER_CONSENT_VERSION;
        const row = await tx.newsletterConsent.upsert({
          where: { userId_channel: { userId, channel: input.channel } },
          create: { userId, channel: input.channel, optedInAt, verifiedAt, consentVersion },
          update: { optedInAt, verifiedAt, consentVersion, version: { increment: 1 } },
        });
        await this.audit.record({ actorId: userId, requestId: getRequestId(), action: 'newsletter.consent.updated',
          entityType: 'NewsletterConsent', entityId: userId,
          before: { channel: input.channel, version: current?.version ?? 0, enabled: Boolean(current?.optedInAt) },
          after: { channel: input.channel, version: row.version, enabled: input.enabled, consentVersion, optedInAt: optedInAt?.toISOString() ?? null },
        }, tx);
        // Only a fresh, verified SMS opt-in can issue the welcome coupon.
        // The production gate stays off until terms and customer delivery are accepted.
        if (input.channel === 'SMS' && input.enabled && !currentEnabled && optedInAt) {
          const issued = await issueNewsletterWelcomeCoupon(tx, userId, optedInAt);
          if (issued) {
            await this.audit.record({ actorId: userId, requestId: getRequestId(),
              action: 'newsletter.welcome.issued', entityType: 'Coupon', entityId: issued.couponId,
              after: { promotionId: issued.promotionId },
            }, tx);
            await queueNewsletterWelcomeSms(tx, userId, row.version, issued, optedInAt);
          }
        }
      }
      return { response: { recorded: true } };
    } });
    // Idempotency records preserve the command result, not an obsolete consent view.
    return this.me(userId);
  }

  /** Separate, purpose-specific consent. A newsletter opt-in is never enough. */
  async reviewInvitationPreference(userId: string, db?: Prisma.TransactionClient): Promise<ReviewInvitationPreference> {
    if (!db) return this.prisma.$transaction(tx => this.reviewInvitationPreference(userId, tx), { isolationLevel: 'RepeatableRead' });
    const [identity, membership, current] = await Promise.all([
      this.identity(userId, db),
      db.newsletterConsent.findUnique({ where: { userId_channel: { userId, channel: 'SMS' } } }),
      db.reviewInvitationConsent.findUnique({ where: { userId } }),
    ]);
    const verified = newsletterVerifiedIdentity(identity, 'SMS');
    const member = newsletterConsentIsCurrent(membership ?? undefined, verified?.verifiedAt);
    return {
      consentVersion: REVIEW_INVITATION_CONSENT_VERSION,
      available: member && reviewInvitationReadiness().ready,
      enabled: member && Boolean(current?.optedInAt && current.policyVersion === REVIEW_INVITATION_CONSENT_VERSION
        && current.newsletterGeneration === membership?.version),
      generation: current?.version ?? 0, newsletterGeneration: membership?.version ?? 0,
    };
  }

  async updateReviewInvitation(userId: string, input: ReviewInvitationConsentInput, key: string): Promise<ReviewInvitationPreference> {
    const currentGeneration = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
    if (typeof input.enabled !== 'boolean' || typeof input.consentVersion !== 'string'
      || (input.enabled && (!currentGeneration(input.expectedGeneration) || !currentGeneration(input.expectedNewsletterGeneration))))
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A current review consent generation is required.' });
    if (input.enabled && input.consentVersion !== REVIEW_INVITATION_CONSENT_VERSION)
      throw new ConflictException({ code: 'CONFLICT', message: 'Reload the review invitation consent policy.' });
    await this.records.run({ actorId: userId, scope: 'newsletter.review-invitations', key, payload: input, execute: async tx => {
      // Same order of locks as marketing dispatch; global unsubscribe remains
      // authoritative and does not need to know about the independent grant.
      await tx.$queryRaw`SELECT "userId" FROM "NewsletterConsent" WHERE "userId"=${userId} AND channel::text='SMS' FOR UPDATE`;
      await tx.$queryRaw`SELECT u.id FROM "User" u JOIN "Customer" c ON c."userId"=u.id WHERE u.id=${userId} FOR SHARE OF u,c`;
      await tx.$queryRaw`SELECT "userId" FROM "ReviewInvitationConsent" WHERE "userId"=${userId} FOR UPDATE`;
      const before = await this.reviewInvitationPreference(userId, tx);
      if (input.enabled && (before.generation !== input.expectedGeneration || before.newsletterGeneration !== input.expectedNewsletterGeneration))
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Review invitation consent changed. Explicitly confirm again.' });
      if (input.enabled && !before.available)
        throw new ConflictException({ code: 'CONFLICT', message: 'Review invitation SMS is not ready for this account.' });
      if (!input.enabled || !before.enabled) {
        const values = { optedInAt: input.enabled ? new Date() : null, policyVersion: REVIEW_INVITATION_CONSENT_VERSION,
          newsletterGeneration: before.newsletterGeneration };
        const row = await tx.reviewInvitationConsent.upsert({ where: { userId },
          create: { userId, ...values }, update: { ...values, version: { increment: 1 } } });
        await this.audit.record({ actorId: userId, requestId: getRequestId(), action: 'newsletter.review-invitations.updated',
          entityType: 'ReviewInvitationConsent', entityId: userId,
          before: { generation: before.generation, enabled: before.enabled },
          after: { generation: row.version, enabled: input.enabled, policyVersion: row.policyVersion, newsletterGeneration: row.newsletterGeneration },
        }, tx);
      }
      return { response: { recorded: true } };
    } });
    return this.reviewInvitationPreference(userId);
  }

  async admin(): Promise<NewsletterAdminStatus> {
    const counts = await this.prisma.$queryRaw<{ channel: NewsletterChannel; count: bigint }[]>`
      SELECT n.channel, COUNT(*)::bigint AS count
      FROM "NewsletterConsent" n
      JOIN "User" u ON u.id = n."userId" AND u.status::text = 'ACTIVE' AND u."deletedAt" IS NULL
      JOIN "Customer" c ON c."userId" = u.id AND c.status::text = 'ACTIVE'
      WHERE n."optedInAt" IS NOT NULL AND n."consentVersion" = ${NEWSLETTER_CONSENT_VERSION}
      AND (
        (n.channel::text = 'SMS' AND u."isMobileVerified" AND u.mobile = c.mobile AND u.mobile ~ '^[+]989[0-9]{9}$' AND n."verifiedAt" = u."mobileVerifiedAt")
        OR (n.channel::text = 'EMAIL' AND u."isEmailVerified" AND u.email IS NOT NULL AND n."verifiedAt" = u."emailVerifiedAt")
      ) GROUP BY n.channel`;
    const count = (channel: NewsletterChannel) => Number(counts.find(row => row.channel === channel)?.count ?? 0n);
    const policy = newsletterSmsPolicy();
    const welcomeCoupon = await newsletterWelcomeReadiness(this.prisma, new Date());
    return { consentVersion: NEWSLETTER_CONSENT_VERSION, reviewInvitations: reviewInvitationReadiness(), welcomeCoupon: { ...welcomeCoupon,
      smsDeliveryReady: welcomeCoupon.ready && newsletterWelcomeSmsApproved() }, channels: {
      sms: { available: policy !== null && Boolean(newsletterCampaignCutoff()), subscribed: count('SMS'), ...newsletterSmsReadiness(), alertReport: await aggregateAlertReports(this.prisma, new Date(), policy !== null && marketingReportEnabled()) },
      email: { available: false, subscribed: count('EMAIL') },
    } };
  }
}
