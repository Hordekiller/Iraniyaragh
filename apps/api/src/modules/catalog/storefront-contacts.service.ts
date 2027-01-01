import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ContactChannel, StorefrontContactLink, StorefrontContactsAdmin, StorefrontContactsUpdate, StorefrontIdentityAdmin, StorefrontIdentityUpdate } from '@iranyaragh/contracts';
import { DEFAULT_STOREFRONT_TRUST_SEAL, isStorefrontTrustSeal } from '@iranyaragh/contracts/storefront-trust-seal.cjs';
import { defaultStorefrontIdentity, normalizeStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';

const CHANNELS: readonly ContactChannel[] = ['instagram', 'whatsapp', 'bale', 'phone', 'other'];
const CONTACT_ID = 'storefront';

export function validateContactsUpdate(raw: unknown): StorefrontContactsUpdate {
  const input = raw as StorefrontContactsUpdate;
  if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 || !Array.isArray(input.links) || input.links.length > 12) {
    throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Invalid contact settings.' });
  }
  const seen = new Set<string>();
  const links = input.links.map((item): StorefrontContactLink => {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(item.id) || seen.has(item.id)
      || !CHANNELS.includes(item.channel) || typeof item.label !== 'string' || item.label.trim().length < 2 || item.label.trim().length > 40
      || typeof item.value !== 'string' || item.value.length > 500) {
      throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Invalid contact link.' });
    }
    seen.add(item.id);
    const value = item.value.trim();
    if (item.channel === 'phone') {
      const digits = value.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776)).replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632)).replace(/[\s()-]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(digits)) throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Invalid phone number.' });
      return { id: item.id, channel: item.channel, label: item.label.trim(), value: digits };
    }
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Invalid contact URL.' }); }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.port) {
      throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Contact links must use HTTPS.' });
    }
    return { id: item.id, channel: item.channel, label: item.label.trim(), value: url.href };
  });
  if (input.trustSeal !== undefined && input.trustSeal !== null && (!isStorefrontTrustSeal(input.trustSeal) || input.trustSealVerified !== true)) {
    throw new BadRequestException({ code: 'INVALID_CONTACTS', message: 'Invalid eNAMAD reference.' });
  }
  return { expectedVersion: input.expectedVersion, links, ...(input.trustSeal !== undefined ? { trustSeal: input.trustSeal } : {}), ...(input.trustSealVerified === true ? { trustSealVerified: true as const } : {}) };
}

export function validateIdentityUpdate(raw: unknown): StorefrontIdentityUpdate {
  const input = raw as StorefrontIdentityUpdate;
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 2 ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new BadRequestException({ code: 'INVALID_IDENTITY', message: 'Invalid storefront identity settings.' });
  }
  if (input.identity === null) return { expectedVersion: input.expectedVersion, identity: null };
  const identity = normalizeStorefrontIdentity(input.identity);
  if (!identity) throw new BadRequestException({ code: 'INVALID_IDENTITY', message: 'Invalid storefront identity text.' });
  return { expectedVersion: input.expectedVersion, identity };
}

@Injectable()
export class StorefrontContactsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService) {}

  private project(row: { links: Prisma.JsonValue; trustSeal?: Prisma.JsonValue; publicIdentity?: Prisma.JsonValue; version: number; updatedAt: Date } | null): StorefrontContactsAdmin {
    const raw = row?.trustSeal;
    const trustSeal = raw == null ? DEFAULT_STOREFRONT_TRUST_SEAL : isStorefrontTrustSeal(raw) ? raw : null;
    return { identity: normalizeStorefrontIdentity(row?.publicIdentity) ?? defaultStorefrontIdentity(), trustSeal, links: row ? row.links as StorefrontContactLink[] : [], version: row?.version ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  async readAdmin(): Promise<StorefrontContactsAdmin> {
    return this.project(await this.prisma.storefrontContactConfig.findUnique({ where: { id: CONTACT_ID } }));
  }

  async readPublic() { const { links, trustSeal } = await this.readAdmin(); return { links, trustSeal }; }

  async readIdentity() {
    const row = await this.prisma.storefrontContactConfig.findUnique({ where: { id: CONTACT_ID }, select: { publicIdentity: true } });
    return normalizeStorefrontIdentity(row?.publicIdentity) ?? defaultStorefrontIdentity();
  }

  async updateIdentity(actorId: string, requestId: string, raw: unknown): Promise<StorefrontIdentityAdmin> {
    const input = validateIdentityUpdate(raw);
    return this.prisma.$transaction(async tx => {
      // Same singleton/version/lock as contact edits: neither writer can erase the other.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892598)`;
      const current = await tx.storefrontContactConfig.findUnique({ where: { id: CONTACT_ID } });
      if ((current?.version ?? 0) !== input.expectedVersion) {
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Contact settings changed; reload before saving.' });
      }
      const identity = input.identity ?? Prisma.DbNull;
      const row = await tx.storefrontContactConfig.upsert({
        where: { id: CONTACT_ID },
        create: { id: CONTACT_ID, version: 1, publicIdentity: identity },
        update: { version: input.expectedVersion + 1, publicIdentity: identity },
      });
      const before = { identity: normalizeStorefrontIdentity(current?.publicIdentity) ?? defaultStorefrontIdentity(), version: current?.version ?? 0 };
      const after = { identity: normalizeStorefrontIdentity(row.publicIdentity) ?? defaultStorefrontIdentity(), version: row.version, updatedAt: row.updatedAt.toISOString() };
      await this.audit.record({ actorId, requestId, action: 'storefront.identity.updated', entityType: 'storefront_contact_config', entityId: CONTACT_ID, before, after }, tx);
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 });
  }

  async update(actorId: string, requestId: string, raw: unknown): Promise<StorefrontContactsAdmin> {
    const input = validateContactsUpdate(raw);
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1752064113, 1935892598)`;
      const current = await tx.storefrontContactConfig.findUnique({ where: { id: CONTACT_ID } });
      if ((current?.version ?? 0) !== input.expectedVersion) {
        throw new ConflictException({ code: 'STALE_VERSION', message: 'Contact settings changed; reload before saving.' });
      }
      const before = this.project(current);
      // Omitted by old clients: preserve the published seal. Explicit null stores
      // a disabled marker, distinct from an unconfigured legacy row.
      const seal = input.trustSeal === undefined ? {} : { trustSeal: input.trustSeal ?? { disabled: true } };
      const row = await tx.storefrontContactConfig.upsert({ where: { id: CONTACT_ID },
        create: { id: CONTACT_ID, version: 1, links: input.links, ...seal },
        update: { version: input.expectedVersion + 1, links: input.links, ...seal } });
      const after = this.project(row);
      await this.audit.record({ actorId, requestId, action: 'storefront.contacts.updated', entityType: 'storefront_contact_config', entityId: CONTACT_ID, before, after }, tx);
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 5000, maxWait: 2000 });
  }
}
