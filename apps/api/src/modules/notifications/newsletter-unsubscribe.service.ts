import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { getRequestId } from '../../common/request-context';
import { AuditLogService } from '../audit/audit-log.service';

export function newsletterUnsubscribeTokenHash(token: string): string {
  return createHash('sha256').update('newsletter-unsubscribe:v1\0').update(token, 'utf8').digest('hex');
}

@Injectable()
export class NewsletterUnsubscribeService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditLogService) {}

  /** Single-purpose bearer capability. No identity/membership oracle, no
   * account privileges, no network I/O, no plaintext token persistence. */
  async revoke(token: string): Promise<{ processed: true }> {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) return { processed: true };
    const hash = newsletterUnsubscribeTokenHash(token);
    await this.prisma.$transaction(async tx => {
      const delivery = await tx.newsletterDelivery.findUnique({ where: { unsubscribeTokenHash: hash },
        select: { userId: true, consentGeneration: true, channel: true, claimedAt: true } });
      if (!delivery || delivery.channel !== 'SMS' || !delivery.claimedAt) return;
      // Tokens remain useful while the exact consent generation is active,
      // including after the provider is disabled. Old messages never revoke
      // a subsequently re-verified opt-in.
      const { count } = await tx.newsletterConsent.updateMany({
        where: { userId: delivery.userId, channel: 'SMS', version: delivery.consentGeneration, optedInAt: { not: null } },
        data: { optedInAt: null, version: { increment: 1 } },
      });
      if (count) await this.audit.record({ requestId: getRequestId(), action: 'newsletter.consent.link_revoked',
        entityType: 'NewsletterConsent', entityId: delivery.userId,
        before: { channel: 'SMS', version: delivery.consentGeneration, enabled: true },
        after: { channel: 'SMS', version: delivery.consentGeneration + 1, enabled: false },
      }, tx);
    }, { isolationLevel: 'ReadCommitted' });
    return { processed: true };
  }
}
