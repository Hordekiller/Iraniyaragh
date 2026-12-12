import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { Prisma, SalesChannelSetting } from '@prisma/client';
import type { MarketplaceChannel, SalesChannelSettingView, SalesChannelSettingsInput } from '@iranyaragh/contracts';
import { getRequestId } from '../../common/request-context';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { publicProductWhere } from '../catalog/public-catalog-policy';

const registration: Record<MarketplaceChannel, string> = {
  TOROB: 'https://panel.torob.com/',
  EMALLS: 'https://emalls.ir/ShopRequest/',
};
const channels: readonly MarketplaceChannel[] = ['TOROB', 'EMALLS'];
const stale = () => new ConflictException({ code: 'STALE_VERSION', message: 'Reload the channel settings.' });

@Injectable()
export class SalesChannelsService {
  constructor(private readonly db: PrismaService, private readonly records: CatalogIdempotencyService, private readonly audit: AuditLogService) {}

  private productSamples(db: Prisma.TransactionClient, ids: string[]) {
    return db.product.findMany({
      where: { ...publicProductWhere, id: { in: ids }, status: 'ACTIVE', variants: { some: { status: 'ACTIVE', isActive: true } } },
      select: { id: true, slug: true, name: true },
    });
  }

  private view(channel: MarketplaceChannel, row: SalesChannelSetting | undefined, samples: SalesChannelSettingView['samples']): SalesChannelSettingView {
    const ids = row?.sampleProductIds ?? [];
    const byId = new Map(samples.map(sample => [sample.id, sample]));
    return {
      channel, registrationUrl: registration[channel], version: row?.version ?? 0, onboarding: row?.onboarding ?? 'NOT_REGISTERED',
      merchantReference: row?.merchantReference ?? null, trackingEnabled: row?.trackingEnabled ?? false,
      sampleProductIds: ids, samples: ids.flatMap(id => byId.get(id) ?? []),
    };
  }

  async list() {
    const rows = await this.db.salesChannelSetting.findMany({ where: { channel: { in: [...channels] } } });
    const ids = [...new Set(rows.flatMap(row => row.sampleProductIds))];
    const samples = ids.length ? await this.productSamples(this.db, ids) : [];
    return channels.map(channel => this.view(channel, rows.find(row => row.channel === channel), samples));
  }

  update(channel: MarketplaceChannel, actorId: string, key: string, input: SalesChannelSettingsInput) {
    const { expectedVersion, sampleProductIds, trackingEnabled, onboarding } = input;
    const merchantReference = input.merchantReference?.trim() || null;
    if (new Set(sampleProductIds).size !== sampleProductIds.length || (merchantReference && /\p{Cc}/u.test(merchantReference))) {
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Provide distinct catalog products and a public merchant reference.' });
    }
    const values = { sampleProductIds, trackingEnabled, onboarding, merchantReference };
    return this.records.run({ actorId, scope: `sales-channels.${channel}`, key, payload: { expectedVersion, ...values }, execute: async tx => {
      const current = await tx.salesChannelSetting.findUnique({ where: { channel } });
      if ((current?.version ?? 0) !== expectedVersion) throw stale();
      const samples = sampleProductIds.length ? await this.productSamples(tx, sampleProductIds) : [];
      if (samples.length !== sampleProductIds.length) throw new BadRequestException({ code: 'INVALID_REFERENCE', message: 'A sample product is no longer public.' });
      const { count } = current
        ? await tx.salesChannelSetting.updateMany({ where: { channel, version: expectedVersion }, data: { ...values, version: { increment: 1 } } })
        : await tx.salesChannelSetting.createMany({ data: { channel, ...values }, skipDuplicates: true });
      if (!count) throw stale();
      const version = expectedVersion + 1;
      await this.audit.record({ actorId, requestId: getRequestId(), action: 'sales_channel.settings.updated', entityType: 'SalesChannel',
        entityId: channel, before: { version: expectedVersion, onboarding: current?.onboarding ?? 'NOT_REGISTERED',
          trackingEnabled: current?.trackingEnabled ?? false }, after: { version, onboarding, trackingEnabled } }, tx);
      return { response: this.view(channel, { channel, version, ...values }, samples) };
    } });
  }
}
