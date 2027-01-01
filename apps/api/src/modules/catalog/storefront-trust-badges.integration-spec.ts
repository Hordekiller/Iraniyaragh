import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { StorefrontTrustBadgesService } from './storefront-trust-badges.service';

describe.sequential('Generic trust badge disposable PostgreSQL lifecycle', () => {
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const service = new StorefrontTrustBadgesService(prisma, audit, new ConfigService({
    STOREFRONT_ORIGIN: 'https://store.example.org', PUBLIC_MEDIA_ORIGIN: 'https://store.example.org/media/products',
  }));
  const run = randomUUID();
  let actor = '', media = '', connected = false;
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
    actor = (await prisma.user.create({ data: { email: `badge-${run}@example.test` } })).id;
    media = (await prisma.productMedia.create({ data: { assetScope: 'STOREFRONT', kind: 'IMAGE', role: 'GALLERY', position: 0,
      state: 'READY', detectedMime: 'image/webp', bytes: 100n, width: 240, height: 120, checksumSha256: 'a'.repeat(64),
      objectKey: `test/badge-${run}`, originalFilename: 'fixture.webp', declaredMime: 'image/webp', declaredBytes: 100n,
      altText: 'Synthetic fixture', createdById: actor, uploadExpiresAt: new Date(), renditions: { create: {
        purpose: 'CARD', checksumSha256: 'a'.repeat(64), format: 'webp', width: 240, height: 120, bytes: 100n, objectKey: `test/badge-${run}/card.webp`,
      } } } })).id;
  });
  afterAll(async () => {
    if (!connected) return;
    await prisma.storefrontTrustBadgeConfig.deleteMany({ where: { id: 'storefront' } });
    if (media) await prisma.productMedia.deleteMany({ where: { id: media } });
    if (actor) {
      await prisma.auditLog.deleteMany({ where: { actorId: actor } });
      await prisma.user.deleteMany({ where: { id: actor } });
    }
    await prisma.$disconnect();
  });
  it('creates no badge by default, enforces READY reference at DB level, audits and withdraws without touching eNAMAD', async () => {
    const before = await prisma.storefrontContactConfig.findUnique({ where: { id: 'storefront' } });
    expect(await service.readPublic()).toEqual([]);
    const issuerDomain = 'issuer.example.org';
    const badge = { id: 'synthetic', issuerType: 'EXTERNAL_ISSUER', label: 'Synthetic fixture', issuerDomain, verificationUrl: `https://${issuerDomain}/check`,
      mediaId: media, enabled: true, expiresAt: null };
    await service.update(actor, run, { expectedVersion: 0, approvedDomains: [issuerDomain], domainsAttested: true, publicationAttested: true, badges: [badge] });
    expect(await prisma.storefrontTrustBadgeMediaReference.findUnique({ where: { configId_mediaId: { configId: 'storefront', mediaId: media } } })).toMatchObject({ mediaState: 'READY' });
    // PostgreSQL RESTRICT on this composite key produces SQLSTATE 23001;
    // Prisma 6.19 reports it as an unknown request error, not P2003.
    await expect(prisma.productMedia.update({ where: { id: media }, data: { state: 'ARCHIVED', archivedAt: new Date() } }))
      .rejects.toThrow(/code: "23001"[\s\S]*violates RESTRICT setting of foreign key constraint[\s\S]*StorefrontTrustBadgeMediaReference_mediaId_mediaState_fkey/u);
    expect(await prisma.productMedia.findUnique({ where: { id: media } })).toMatchObject({ state: 'READY', archivedAt: null });
    expect(await service.readPublic()).toMatchObject([{ id: 'synthetic', image: { url: `/media/products/test/badge-${run}/card.webp` } }]);
    expect(await prisma.auditLog.count({ where: { actorId: actor, action: 'storefront.trust_badges.updated' } })).toBe(1);
    await service.update(actor, run + '-withdraw', { expectedVersion: 1, approvedDomains: [], badges: [] });
    expect(await service.readPublic()).toEqual([]);
    expect(await prisma.storefrontTrustBadgeMediaReference.count({ where: { mediaId: media } })).toBe(0);
    await prisma.productMedia.update({ where: { id: media }, data: { state: 'ARCHIVED', archivedAt: new Date() } });
    expect(await prisma.productMedia.findUnique({ where: { id: media } })).toMatchObject({ state: 'ARCHIVED', archivedAt: expect.any(Date) });
    expect(await prisma.storefrontContactConfig.findUnique({ where: { id: 'storefront' } })).toEqual(before);
  });
});
