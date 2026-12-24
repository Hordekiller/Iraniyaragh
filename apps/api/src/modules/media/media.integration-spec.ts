import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';

describe.sequential('Product media database invariants', () => {
  const prisma = new PrismaService();
  const runId = randomUUID().replaceAll('-', '').slice(0, 20);
  let connected = false;
  let actorId = '';
  let productId = '';

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    const actor = await prisma.user.create({
      data: { email: `media-${runId}@example.test`, status: 'ACTIVE' },
    });
    actorId = actor.id;
    const product = await prisma.product.create({
      data: { name: `Media ${runId}`, slug: `media-${runId}` },
    });
    productId = product.id;
  });

  afterAll(async () => {
    if (!connected) return;
    await prisma.productMedia.deleteMany({ where: { assetScope: 'HIGHLIGHT', createdById: actorId } });
    await prisma.productMedia.deleteMany({ where: { productId, kind: 'VIDEO' } });
    await prisma.productMedia.deleteMany({ where: { productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  const mediaData = (position: number) => ({
    productId,
    kind: 'IMAGE' as const,
    state: 'READY' as const,
    role: 'PRIMARY' as const,
    position,
    objectKey: `test/${runId}/${randomUUID()}.webp`,
    originalFilename: 'primary.webp',
    declaredMime: 'image/webp',
    declaredBytes: 100n,
    detectedMime: 'image/webp',
    bytes: 100n,
    width: 100,
    height: 100,
    checksumSha256: randomUUID().replaceAll('-', '').repeat(2),
    createdById: actorId,
    uploadExpiresAt: new Date(Date.now() + 60_000),
  });

  it('allows only one active primary under concurrent writes', async () => {
    const results = await Promise.allSettled([
      prisma.productMedia.create({ data: mediaData(0) }),
      prisma.productMedia.create({ data: mediaData(1) }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    await expect(prisma.productMedia.count({
      where: { productId, role: 'PRIMARY', state: { not: 'ARCHIVED' } },
    })).resolves.toBe(1);
  });

  it('releases position and primary uniqueness only after archival', async () => {
    await prisma.productMedia.updateMany({
      where: { productId, role: 'PRIMARY' },
      data: { state: 'ARCHIVED', archivedAt: new Date() },
    });
    await expect(prisma.productMedia.create({ data: mediaData(0) })).resolves.toMatchObject({
      productId,
      position: 0,
      role: 'PRIMARY',
    });
  });
  it('commits a highlight with its own two renditions without weakening legacy product-video metadata', async () => {
    const video = {
      ...mediaData(10), kind: 'VIDEO' as const, role: 'GALLERY' as const,
      objectKey: `test/${runId}/${randomUUID()}.mp4`, originalFilename: 'highlight.mp4',
      declaredMime: 'video/mp4', detectedMime: 'video/mp4',
      durationMs: 2000, hasAudio: false,
    };
    const highlight = { ...video, productId: null, assetScope: 'HIGHLIGHT' as const };
    const pending = await prisma.productMedia.create({
      data: { ...highlight, state: 'PROCESSING', detectedMime: null, bytes: null, width: null,
        height: null, checksumSha256: null, durationMs: null, hasAudio: null },
    });
    const ready = await prisma.$transaction(async tx => {
      const result = await tx.productMedia.update({
        where: { id: pending.id },
        data: { state: 'READY', bytes: 100n, width: 100, height: 100,
          detectedMime: 'video/mp4', durationMs: 2000, hasAudio: false,
          checksumSha256: video.checksumSha256 },
      });
      await tx.productMediaRendition.createMany({
        data: (['VIDEO_PLAYBACK','THUMBNAIL'] as const).map((purpose,index) => ({
          mediaId: result.id, purpose, format: index === 0 ? 'mp4' : 'jpeg',
          objectKey: `test/${runId}/${randomUUID()}`,
          bytes: 100n, width: 100, height: 100, checksumSha256: video.checksumSha256,
        })),
      });
      return result;
    });
    expect(ready.posterMediaId).toBeNull();
    await expect(prisma.productMediaRendition.count({ where: { mediaId: ready.id } })).resolves.toBe(2);
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { durationMs: 30001 } })).rejects.toThrow();
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { detectedMime: 'video/webm' } })).rejects.toThrow();
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { declaredMime: 'video/webm' } })).rejects.toThrow();
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { width: null } })).rejects.toThrow();
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { hasAudio: null } })).rejects.toThrow();
    await expect(prisma.productMedia.create({ data: { ...video, objectKey: `test/${runId}/${randomUUID()}` } })).rejects.toThrow();
    const poster = await prisma.productMedia.create({ data: { ...mediaData(11), role: 'VIDEO_POSTER' } });
    await expect(prisma.productMedia.update({ where: { id: ready.id }, data: { posterMediaId: poster.id } })).rejects.toThrow();
    await expect(prisma.productMedia.create({
      data: { ...video, objectKey: `test/${runId}/${randomUUID()}`, posterMediaId: poster.id },
    })).resolves.toMatchObject({ posterMediaId: poster.id, state: 'READY' });
  });

});
