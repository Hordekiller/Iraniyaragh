import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { StorefrontFooterAdmin, StorefrontFooterUpdate } from '@iranyaragh/contracts';
import { defaultStorefrontFooter, normalizeStorefrontFooter } from '@iranyaragh/contracts/storefront-footer.cjs';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { StorefrontContactsService } from './storefront-contacts.service';

export function validateFooterUpdate(raw: unknown): StorefrontFooterUpdate {
  const input = raw as StorefrontFooterUpdate;
  const config = normalizeStorefrontFooter(raw);
  if (!config || !Array.isArray(input.groups) || !Array.isArray(input.androidApps) || !input.iosInstall || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0
    || Object.keys(input).some(key => !['expectedVersion', 'groups', 'quickLinks', 'directions', 'androidApps', 'iosInstall'].includes(key))) {
    throw new BadRequestException({ code: 'INVALID_FOOTER', message: 'Invalid footer settings.' });
  }
  return { ...config, expectedVersion: input.expectedVersion };
}

@Injectable()
export class StorefrontFooterService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService, @Inject(StorefrontContactsService) private readonly contacts: StorefrontContactsService) {}
  private project(row: { config: Prisma.JsonValue; version: number; updatedAt: Date } | null): StorefrontFooterAdmin {
    const config = normalizeStorefrontFooter(row?.config) ?? defaultStorefrontFooter();
    return { ...config, version: row?.version ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null };
  }
  async readAdmin() { return this.project(await this.prisma.storefrontFooterConfig.findUnique({ where: { id: 'storefront' } })); }
  async readPublic() {
    const [{ groups, quickLinks, directions, androidApps, iosInstall }, identity] = await Promise.all([this.readAdmin(), this.contacts.readIdentity()]);
    return { identity, groups, quickLinks, directions: directions.enabled ? directions : { ...directions, url: '' }, androidApps: androidApps.map(app => app.enabled ? app : { ...app, url: '' }), iosInstall };
  }
  async update(actorId: string, requestId: string, raw: unknown): Promise<StorefrontFooterAdmin> {
    const { expectedVersion, ...config } = validateFooterUpdate(raw);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892603)`;
      const current = await tx.storefrontFooterConfig.findUnique({ where: { id: 'storefront' } });
      if ((current?.version ?? 0) !== expectedVersion) {
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Footer changed; reload before saving.' });
      }
      const row = await tx.storefrontFooterConfig.upsert({
        where: { id: 'storefront' },
        create: { id: 'storefront', version: 1, config },
        update: { version: expectedVersion + 1, config },
      });
      const after = this.project(row);
      await this.audit.record({ actorId, requestId, action: 'storefront.footer.updated', entityType: 'storefront_footer_config', entityId: 'storefront', before: this.project(current), after }, tx);
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 });
  }
}
