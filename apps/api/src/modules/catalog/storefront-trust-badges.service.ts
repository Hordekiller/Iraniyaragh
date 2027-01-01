import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { StorefrontTrustBadgeConfig, StorefrontTrustBadgeInput, StorefrontTrustBadgePublic, StorefrontTrustBadgeUpdate } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { lockMediaReferences } from '../media/media-reference-lock';
import { publicMediaUrl } from '../media/media-url';

const ID = /^[A-Za-z0-9_-]{1,64}$/u;
const MEDIA = /^[A-Za-z0-9_-]{1,128}$/u;
const CONFIG_ID = 'storefront';
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const RESERVED_SUFFIX = /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa)$/u;
const unsafe = (message: string) => new BadRequestException({ code: 'INVALID_TRUST_BADGE', message });
export function validIssuerDomain(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 253 || RESERVED_SUFFIX.test(value) || /(?:^|\.)enamad\.ir$/u.test(value)) return false;
  const parts = value.split('.');
  return parts.length >= 2 && /^[a-z]{2,63}$/u.test(parts.at(-1)!) &&
    parts.every(part => HOST_LABEL.test(part) && !part.startsWith('xn--'));
}
export function validVerificationUrl(domain: unknown, value: unknown): value is string {
  if (!validIssuerDomain(domain) || typeof value !== 'string' || value.length > 500 || !value.startsWith('https://') ||
    /[\s\\]/u.test(value) || /%(?:00|0a|0d|5c)/iu.test(value) || [...value].some(ch => ch.charCodeAt(0) < 32)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === domain && url.host === domain && !url.username && !url.password && !url.hash &&
      value.slice(8).split(/[/?#]/u)[0] === domain;
  } catch { return false; }
}
function validBadge(value: unknown): value is StorefrontTrustBadgeInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const b = value as StorefrontTrustBadgeInput;
  return Object.keys(value).length === 8 && typeof b.id === 'string' && ID.test(b.id) && b.issuerType === 'EXTERNAL_ISSUER' &&
    validVerificationUrl(b.issuerDomain, b.verificationUrl) && typeof b.label === 'string' && b.label.trim().length >= 2 && b.label.length <= 80 &&
    typeof b.mediaId === 'string' && MEDIA.test(b.mediaId) && typeof b.enabled === 'boolean' &&
    (b.expiresAt === null || (typeof b.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(b.expiresAt) && Number.isFinite(Date.parse(b.expiresAt))));
}
export function validateBadgeUpdate(raw: unknown, now = new Date()): StorefrontTrustBadgeUpdate {
  const input = raw as StorefrontTrustBadgeUpdate;
  if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
    !Array.isArray(input.approvedDomains) || input.approvedDomains.length > 8 || !input.approvedDomains.every(validIssuerDomain) ||
    new Set(input.approvedDomains).size !== input.approvedDomains.length ||
    !Array.isArray(input.badges) || input.badges.length > 8 || !input.badges.every(validBadge) ||
    new Set(input.badges.map(b => b.id)).size !== input.badges.length ||
    input.badges.some(b => b.enabled && (!input.approvedDomains.includes(b.issuerDomain) || (b.expiresAt && Date.parse(b.expiresAt) <= now.getTime()))) ||
    (input.badges.some(b => b.enabled) && input.publicationAttested !== true) ||
    (input.approvedDomains.length > 0 && input.domainsAttested !== true)) throw unsafe('Issuer domain or badge approval is invalid.');
  return { expectedVersion: input.expectedVersion, approvedDomains: [...input.approvedDomains], badges: input.badges.map(b => ({
    id: b.id, issuerType: b.issuerType, issuerDomain: b.issuerDomain, verificationUrl: new URL(b.verificationUrl).href,
    label: b.label.trim(), mediaId: b.mediaId, enabled: b.enabled, expiresAt: b.expiresAt ? new Date(b.expiresAt).toISOString() : null,
  })), ...(input.domainsAttested === true ? { domainsAttested: true } : {}), ...(input.publicationAttested === true ? { publicationAttested: true } : {}) };
}
@Injectable()
export class StorefrontTrustBadgesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ConfigService) private readonly config: ConfigService) {}

  private project(row: { version: number; approvedDomains: Prisma.JsonValue; badges: Prisma.JsonValue; updatedAt: Date } | null): StorefrontTrustBadgeConfig {
    return {
      version: row?.version ?? 0, updatedAt: row?.updatedAt.toISOString() ?? null,
      approvedDomains: Array.isArray(row?.approvedDomains) ? row.approvedDomains.filter(validIssuerDomain) : [],
      badges: Array.isArray(row?.badges) ? row.badges.filter(validBadge) : [],
    };
  }
  async readAdmin() { return this.project(await this.prisma.storefrontTrustBadgeConfig.findUnique({ where: { id: CONFIG_ID } })); }
  // Only deployment-owned first-party media, never an issuer-supplied image URL.
  private mediaOrigin() {
    try {
      const store = new URL(this.config.get<string>('STOREFRONT_ORIGIN') ?? '');
      const media = new URL(this.config.get<string>('PUBLIC_MEDIA_ORIGIN') ?? '');
      if (store.origin !== media.origin || media.protocol !== 'https:' || !media.pathname.startsWith('/media/') ||
        media.username || media.password || media.search || media.hash) return null;
      return media;
    } catch { return null; }
  }
  async readPublic(now = new Date()): Promise<StorefrontTrustBadgePublic[]> {
    const config = await this.readAdmin();
    const badges = config.badges.filter(b => b.enabled && config.approvedDomains.includes(b.issuerDomain) &&
      (!b.expiresAt || Date.parse(b.expiresAt) > now.getTime()));
    const origin = this.mediaOrigin();
    if (!origin || !badges.length) return [];
    const rows = await this.prisma.productMedia.findMany({ where: { id: { in: badges.map(b => b.mediaId) }, assetScope: 'STOREFRONT', productId: null, kind: 'IMAGE', state: 'READY' }, include: { renditions: true } });
    return badges.flatMap(b => {
      const r = rows.find(row => row.id === b.mediaId)?.renditions.filter(r => ['THUMBNAIL', 'CARD'].includes(r.purpose) && r.format === 'webp' && r.width > 0 && r.height > 0)
        .sort((a, c) => a.width - c.width)[0];
      if (!r) return [];
      const url = new URL(publicMediaUrl(origin.href, r.objectKey));
      if (url.origin !== origin.origin || !url.pathname.startsWith(origin.pathname.replace(/\/$/u, '') + '/')) return [];
      return [{ id: b.id, issuerDomain: b.issuerDomain, verificationUrl: b.verificationUrl, label: b.label, expiresAt: b.expiresAt,
        image: { url: url.pathname, width: r.width, height: r.height } }];
    });
  }
  async update(actorId: string, requestId: string, raw: unknown) {
    const input = validateBadgeUpdate(raw);
    return this.prisma.$transaction(async tx => {
      await lockMediaReferences(tx);
      const old = await tx.storefrontTrustBadgeConfig.findUnique({ where: { id: CONFIG_ID } });
      if ((old?.version ?? 0) !== input.expectedVersion) throw new ConflictException({ code: 'STALE_VERSION', message: 'Reload badge settings.' });
      const mediaIds = [...new Set(input.badges.map(b => b.mediaId))];
      if (mediaIds.length) {
        const rows = await tx.productMedia.findMany({ where: { id: { in: mediaIds }, assetScope: 'STOREFRONT', productId: null, kind: 'IMAGE', state: 'READY',
          renditions: { some: { purpose: { in: ['THUMBNAIL', 'CARD'] }, format: 'webp', width: { gt: 0 }, height: { gt: 0 } } } }, select: { id: true } });
        if (rows.length !== mediaIds.length) throw unsafe('Choose a ready optimized storefront image.');
      }
      if (input.badges.some(b => b.enabled) && !this.mediaOrigin()) throw unsafe('First-party HTTPS media origin is not configured.');
      const fields = { approvedDomains: input.approvedDomains, badges: input.badges, version: input.expectedVersion + 1 };
      const row = await tx.storefrontTrustBadgeConfig.upsert({ where: { id: CONFIG_ID }, create: { id: CONFIG_ID, ...fields }, update: fields });
      await tx.storefrontTrustBadgeMediaReference.deleteMany({ where: { configId: CONFIG_ID } });
      if (mediaIds.length) await tx.storefrontTrustBadgeMediaReference.createMany({ data: mediaIds.map(mediaId => ({ configId: CONFIG_ID, mediaId })) });
      const after = this.project(row);
      await this.audit.record({ actorId, requestId, action: 'storefront.trust_badges.updated', entityType: 'StorefrontTrustBadgeConfig', entityId: CONFIG_ID,
        before: this.project(old), after: { ...after, domainsAttested: input.domainsAttested === true, publicationAttested: input.publicationAttested === true } }, tx);
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 5000, maxWait: 2000 });
  }
}
