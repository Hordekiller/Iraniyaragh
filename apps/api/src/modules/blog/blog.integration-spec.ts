import { drainBlogDiscovery } from '../discovery/blog-discovery-outbox';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { ProductMediaImageProcessor } from '../media/image-processor.service';
import { IndependentImagesService } from '../media/independent-images.service';
import { ProductMediaCleanupService } from '../media/media-cleanup.service';
import { MediaPolicyService } from '../media/media-policy.service';
import { MediaService } from '../media/media.service';
import type { ProductMediaStorage } from '../media/storage.port';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BlogPostInput } from '@iranyaragh/contracts';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { BlogService } from './blog.service';

function transactionSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe.sequential('Blog workflow on real PostgreSQL', () => {
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const idempotency = new CatalogIdempotencyService(prisma);
  const policy = new MediaPolicyService();
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const storage: ProductMediaStorage = {
    async presignPut({ objectKey, contentType }) { return { url: `https://storage.test/${objectKey}`, requiredHeaders: { 'content-type': contentType }, expiresAt: new Date() }; },
    async headObject(objectKey) {
      const object = objects.get(objectKey);
      return object ? { objectKey, bytes: object.body.length, contentType: object.contentType, checksumSha256: null } : null;
    },
    async getObject(objectKey) { return Readable.from(objects.get(objectKey)!.body); },
    async putObject({ objectKey, body, contentType }) { objects.set(objectKey, { body, contentType }); },
    async deleteObject(objectKey) { objects.delete(objectKey); },
  };
  const assets = new IndependentImagesService(prisma, idempotency, audit, policy, storage);
  const processor = new ProductMediaImageProcessor(prisma, storage, { scan: async () => 'CLEAN' }, policy);
  const mediaService = new MediaService(prisma, audit, idempotency, storage, { enqueue: async () => undefined }, policy);
  const service = new BlogService(prisma, audit, new ConfigService({ PUBLIC_MEDIA_ORIGIN: 'https://media.example.com/products' }));
  const run = randomUUID().replaceAll('-', '').slice(0, 12);
  let author = '', publisher = '', productId = '', mediaId = '', pendingId = '';
  const writer = new Set(['blog.read', 'blog.write']);
  const editor = new Set(['blog.read', 'blog.write', 'blog.publish']);
  const key = () => `k-${randomUUID()}`;
  const body = `<h2>مقدمه</h2><p>${'متن کامل و مفید دربارهٔ انتخاب یراق کابینت. '.repeat(20)}</p>`;
  const input = (suffix: string, over: Partial<BlogPostInput> = {}): BlogPostInput => ({
    slug: `blog-${run}-${suffix}`, title: `مقاله ${suffix}`, excerpt: 'خلاصهٔ پاسخ‌محور مقاله که باید دست‌کم پنجاه نویسه باشد تا انتشار مجاز شود.', bodyHtml: body,
    coverMediaId: null, coverAlt: null, tags: ['یراق'], seoTitle: null, seoDescription: null, sources: [], ...over,
  });

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    author = (await prisma.user.create({ data: { mobile: `+98911${run.slice(0, 7).replace(/\D/gu, '1').padEnd(7, '1')}`, firstName: 'نویسنده', lastName: 'تست' } })).id;
    const product = await prisma.product.create({ data: { name: `BLOG TEST ${run}`, slug: `blog-${run}-product`, status: 'DRAFT' } });
    productId = product.id;
    const media = (state: 'READY' | 'PENDING_UPLOAD', key: string, position: number) => prisma.productMedia.create({ data: { productId, kind: 'IMAGE', state, position, altText: 'متن رسانه', objectKey: `blog-${run}/${key}`, originalFilename: `${key}.jpg`, declaredMime: 'image/jpeg', declaredBytes: 1n, ...(state === 'READY' ? { bytes: 1n, width: 1200, height: 800, detectedMime: 'image/jpeg', checksumSha256: 'b'.repeat(64) } : {}), createdById: author, uploadExpiresAt: new Date(Date.now() + 3_600_000), renditions: { create: [{ purpose: 'DETAIL_LG', format: 'webp', objectKey: `blog-${run}/${key}.webp`, bytes: 1n, width: 1200, height: 800, checksumSha256: 'a'.repeat(64) }] } } });
    mediaId = (await media('READY', 'ready', 1)).id; pendingId = (await media('PENDING_UPLOAD', 'pending', 2)).id;
    publisher = (await prisma.user.create({ data: { mobile: `+98912${run.slice(0, 7).replace(/\D/gu, '2').padEnd(7, '2')}`, firstName: 'ناشر', lastName: 'تست' } })).id;
  });
  afterAll(async () => {
    const posts = await prisma.blogPost.findMany({ where: { slug: { startsWith: `blog-${run}` } }, select: { id: true } });
    const ids = posts.map(post => post.id);
    await prisma.blogPostSlug.deleteMany({ where: { postId: { in: ids } } });
    await prisma.blogPostRevision.deleteMany({ where: { postId: { in: ids } } });
    await prisma.blogPost.deleteMany({ where: { id: { in: ids } } });
    await prisma.blogDiscoveryIntent.deleteMany({ where: { slug: { startsWith: `blog-${run}` } } });
    await prisma.blogCommand.deleteMany({ where: { actorId: { in: [author, publisher] } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [author, publisher] } } });
    const mediaRows = await prisma.productMedia.findMany({ where: { createdById: author }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { entityType: 'ProductMedia', entityId: { in: mediaRows.map(row => row.id) } } });
    await prisma.productMediaRendition.deleteMany({ where: { mediaId: { in: mediaRows.map(row => row.id) } } });
    await prisma.catalogIdempotencyRecord.deleteMany({ where: { actorId: { in: [author, publisher] } } });
    await prisma.productMedia.deleteMany({ where: { OR: [{ productId }, { createdById: author, assetScope: { in: ['BLOG', 'STOREFRONT'] } }] } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.user.deleteMany({ where: { id: { in: [author, publisher] } } });
    await prisma.$disconnect();
  });

  it('refuses invisible tags before saving and keeps one label after normalization', async () => {
    await expect(service.create(author, 'req', input('invisible', { tags: ['\u200c'] }), key())).rejects.toThrow();
    const draft = await service.create(author, 'req', input('labels', { tags: ['لولا', '\u200fلولا'] }), key());
    expect(draft.tags).toEqual(['لولا']);
    expect((await prisma.blogPost.findUniqueOrThrow({ where: { id: draft.id } })).tags).toEqual(['لولا']);
  });

  it('moves draft → review → published, hides it until live, and records revisions', async () => {
    const draft = await service.create(author, 'req', input('flow'), key());
    expect(draft).toMatchObject({ status: 'DRAFT', version: 1, authorId: author });
    await expect(service.getPublic(draft.slug)).rejects.toThrow();
    expect((await service.listPublic(1)).items.some(item => item.slug === draft.slug)).toBe(false);
    const review = await service.transition(author, writer, 'req', draft.id, { action: 'submit', expectedVersion: 1 }, key());
    expect(review.status).toBe('IN_REVIEW');
    await expect(service.transition(author, writer, 'req', draft.id, { action: 'publish', expectedVersion: 2 }, key())).rejects.toThrow(/cannot perform/u);
    const live = await service.transition(publisher, editor, 'req', draft.id, { action: 'publish', expectedVersion: 2 }, key());
    expect(live).toMatchObject({ status: 'PUBLISHED', reviewerId: publisher, selfReviewed: false });
    expect((await service.getPublic(draft.slug)).post).toMatchObject({ slug: draft.slug, readingMinutes: expect.any(Number) });
    expect((await service.listPublic(1)).items.some(item => item.slug === draft.slug)).toBe(true);
    expect((await service.revisions(draft.id)).map(r => r.version)).toEqual([3, 2, 1]);
  });

  it('coalesces edits, fences late responses and withdraws unpublished schedules', async () => {
    const draft = await service.create(author, 'req', input('intent'), key());
    const where = { slug: draft.slug };
    expect(await prisma.blogDiscoveryIntent.findUnique({ where })).toBeNull();
    const future = new Date(Date.now() + 3600000).toISOString();
    await service.transition(publisher, editor, 'req', draft.id, { action: 'publish', expectedVersion: 1, publishAt: future }, key());
    expect((await prisma.blogDiscoveryIntent.findUniqueOrThrow({ where })).dueAt.toISOString()).toBe(future);
    await service.transition(publisher, editor, 'req', draft.id, { action: 'unpublish', expectedVersion: 2 }, key());
    expect(await prisma.blogDiscoveryIntent.findUnique({ where })).toBeNull();
    await service.transition(publisher, editor, 'req', draft.id, { action: 'publish', expectedVersion: 3 }, key());
    const origin = 'https://example.com';
    await drainBlogDiscovery(prisma, origin, async urls => {
      expect(urls).toContain(origin + '/blog/' + draft.slug);
      await service.update(publisher, editor, 'req', draft.id, 4, input('renamed'), key());
      return 'ACCEPTED';
    });
    expect(await prisma.blogDiscoveryIntent.findUniqueOrThrow({ where })).toMatchObject({ attempts: 0, outcome: null, claim: null });
    const seen: string[] = [];
    const drain = () => drainBlogDiscovery(prisma, origin, async urls => { seen.push(...urls); return 'ACCEPTED'; });
    await Promise.all([drain(), drain()]);
    for (const slug of [draft.slug, input('renamed').slug]) {
      expect(seen.filter(url => url === origin + '/blog/' + slug)).toHaveLength(1);
      expect((await prisma.blogDiscoveryIntent.findUniqueOrThrow({ where: { slug } })).outcome).toBe('ACCEPTED');
    }
    await service.transition(publisher, editor, 'req', draft.id, { action: 'archive', expectedVersion: 5 }, key());
    expect((await prisma.blogDiscoveryIntent.findUniqueOrThrow({ where: { slug: input('renamed').slug } })).outcome).toBeNull();
  });

  it('flags a self-review, rejects thin articles and unsupported transitions', async () => {
    const self = await service.create(publisher, 'req', input('self'), key());
    expect((await service.transition(publisher, editor, 'req', self.id, { action: 'publish', expectedVersion: 1 }, key())).selfReviewed).toBe(true);
    const thin = await service.create(author, 'req', input('thin', { bodyHtml: '<p>کوتاه</p>' }), key());
    await expect(service.transition(publisher, editor, 'req', thin.id, { action: 'publish', expectedVersion: 1 }, key())).rejects.toThrow(/at least/u);
    await expect(service.transition(publisher, editor, 'req', thin.id, { action: 'unpublish', expectedVersion: 1 }, key())).rejects.toThrow(/cannot unpublish/u);
  });

  it('schedules publication in the future and only exposes it once due', async () => {
    const post = await service.create(author, 'req', input('later'), key());
    const at = new Date(Date.now() + 3_600_000).toISOString();
    await service.transition(publisher, editor, 'req', post.id, { action: 'publish', expectedVersion: 1, publishAt: at }, key());
    await expect(service.getPublic(post.slug)).rejects.toThrow();
    expect((await service.listPublic(1)).items.some(item => item.slug === post.slug)).toBe(false);
    expect((await service.getPublic(post.slug, new Date(Date.now() + 7_200_000))).post?.slug).toBe(post.slug);
    expect((await service.sitemapRows()).some(row => row.slug === post.slug)).toBe(false);
  });

  it('keeps the old URL as a one-hop redirect after a rename and reserves slugs', async () => {
    const post = await service.create(author, 'req', input('old'), key());
    const live = await service.transition(publisher, editor, 'req', post.id, { action: 'publish', expectedVersion: 1 }, key());
    const renamed = await service.update(publisher, editor, 'req', post.id, live.version, input('new'), key());
    expect(renamed.slug).toBe(`blog-${run}-new`);
    expect(await service.getPublic(`blog-${run}-old`)).toEqual({ post: null, redirectSlug: `blog-${run}-new` });
    await expect(service.create(author, 'req', input('old'), key())).rejects.toThrow(/already used/u);
    const back = await service.update(publisher, editor, 'req', post.id, renamed.version, input('old'), key());
    expect((await service.getPublic(back.slug)).post?.slug).toBe(back.slug);
  });

  it('moves lastmod only for significant edits and requires publish permission to edit live content', async () => {
    const post = await service.create(author, 'req', input('lastmod'), key());
    const live = await service.transition(publisher, editor, 'req', post.id, { action: 'publish', expectedVersion: 1 }, key());
    await expect(service.update(author, writer, 'req', post.id, live.version, input('lastmod', { title: 'x' }), key())).rejects.toThrow(/publish permission/u);
    const same = await service.update(publisher, editor, 'req', post.id, live.version, input('lastmod', { title: live.title }), key());
    expect(same.contentUpdatedAt).toBe(live.contentUpdatedAt);
    const changed = await service.update(publisher, editor, 'req', post.id, same.version, input('lastmod', { title: 'عنوان تازه' }), key());
    expect(Date.parse(changed.contentUpdatedAt)).toBeGreaterThan(Date.parse(live.contentUpdatedAt));
  });

  it('is idempotent per key, rejects key reuse with other payloads and stale versions', async () => {
    const k = key();
    const first = await service.create(author, 'req', input('idem'), k);
    expect((await service.create(author, 'req', input('idem'), k)).id).toBe(first.id);
    await expect(service.create(author, 'req', input('idem-other'), k)).rejects.toThrow(/different/u);
    await expect(service.update(author, writer, 'req', first.id, 99, input('idem'), key())).rejects.toThrow(/reload/u);
    expect(await prisma.blogPost.count({ where: { slug: first.slug } })).toBe(1);
  });

  it('stores body images with real dimensions, and refuses unavailable media or missing alt', async () => {
    const withImage = (id: string, alt = 'لولای نصب‌شده') => `${body}<img data-media-id="${id}" alt="${alt}">`;
    const post = await service.create(author, 'req', input('images', { bodyHtml: withImage(mediaId), coverMediaId: mediaId, coverAlt: 'تصویر شاخص' }), key());
    expect(post.bodyHtml).toContain(`src="https://media.example.com/products/blog-${run}/ready.webp"`);
    expect(post.bodyHtml).toMatch(/width="1200" height="800" alt="لولای نصب‌شده" loading="lazy"/u);
    expect(post.cover).toMatchObject({ width: 1200, height: 800, alt: 'تصویر شاخص' });
    await expect(service.create(author, 'req', input('pending', { bodyHtml: withImage(pendingId) }), key())).rejects.toThrow(/available/u);
    await expect(service.create(author, 'req', input('cover-pending', { coverMediaId: pendingId, coverAlt: 'x' }), key())).rejects.toThrow(/cover/u);
    await prisma.productMedia.update({ where: { id: mediaId }, data: { altText: null } });
    await expect(service.create(author, 'req', input('noalt', { bodyHtml: `${body}<img data-media-id="${mediaId}">` }), key())).rejects.toThrow(/alt text/u);
    await prisma.productMedia.update({ where: { id: mediaId }, data: { altText: 'متن رسانه' } });
    // A round trip through the editor (stored HTML sent back) is stable and not a significant change.
    const again = await service.update(author, writer, 'req', post.id, post.version, { ...input('images'), bodyHtml: post.bodyHtml, coverMediaId: mediaId, coverAlt: 'تصویر شاخص' }, key());
    expect(again.bodyHtml).toBe(post.bodyHtml);
    expect(again.contentUpdatedAt).toBe(post.contentUpdatedAt);
  });

  it('processes only owned blog uploads and transactionally protects image references', async () => {
    const image = await sharp({ create: { width: 640, height: 426, channels: 3, background: '#445577' } }).png().toBuffer();
    const request = { originalFilename: 'fixture.png', declaredMime: 'image/png' as const, bytes: image.length, altText: 'تصویر آزمایشی' };
    const uploadKey = key();
    const { upload } = (await assets.upload('BLOG', author, uploadKey, request)).data;
    expect((await assets.upload('BLOG', author, uploadKey, request)).data.upload.mediaId).toBe(upload.mediaId);
    const id = upload.mediaId;
    const sourceKey = new URL(upload.uploadUrl).pathname.slice(1);
    const confirm = (actor: string, scope: 'BLOG' | 'STOREFRONT' = 'BLOG', confirmKey = key()) =>
      mediaService.confirmUpload(actor, confirmKey, null, id, {}, { scope, ...(scope === 'BLOG' ? { ownerId: actor } : {}) });
    await expect(confirm(publisher)).rejects.toMatchObject({ status: 404 });
    await expect(confirm(author, 'STOREFRONT')).rejects.toMatchObject({ status: 404 });
    await expect(confirm(author)).rejects.toMatchObject({ response: { code: 'MEDIA_NOT_READY' } });
    const article = input('blog-media', { coverMediaId: id, coverAlt: 'کاور آزمایشی', bodyHtml: `${body}<img data-media-id="${id}" alt="نمودار آزمایشی">` });
    await expect(service.create(author, 'req', article, key())).rejects.toThrow(/available/u);

    objects.set(sourceKey, { body: image, contentType: request.declaredMime });
    const confirmationKey = key();
    expect((await confirm(author, 'BLOG', confirmationKey)).data.media.state).toBe('UPLOADED');
    await processor.process(id);
    expect((await confirm(author, 'BLOG', confirmationKey)).data.media.state).toBe('READY');
    const row = await prisma.productMedia.findUniqueOrThrow({ where: { id } });
    const withCover = (suffix: string, coverMediaId: string) => input(suffix, { coverMediaId, coverAlt: 'کاور آزمایشی' });
    await expect(service.create(author, 'req', withCover('missing-image', randomUUID()), key())).rejects.toThrow(/cover/u);
    const wrongScope = (await assets.upload('STOREFRONT', author, key(), request)).data.upload;
    objects.set(new URL(wrongScope.uploadUrl).pathname.slice(1), { body: image, contentType: request.declaredMime });
    await mediaService.confirmUpload(author, key(), null, wrongScope.mediaId, {}, { scope: 'STOREFRONT' });
    await processor.process(wrongScope.mediaId);
    await expect(service.create(author, 'req', withCover('storefront-image', wrongScope.mediaId), key())).rejects.toThrow(/cover/u);

    const badBytes = Buffer.alloc(image.length, 32);
    const failed = (await assets.upload('BLOG', author, key(), request)).data.upload;
    objects.set(new URL(failed.uploadUrl).pathname.slice(1), { body: badBytes, contentType: request.declaredMime });
    await mediaService.confirmUpload(author, key(), null, failed.mediaId, {}, { scope: 'BLOG', ownerId: author });
    await expect(processor.process(failed.mediaId)).rejects.toThrow('MEDIA_TYPE_UNSUPPORTED');
    expect((await prisma.productMedia.findUniqueOrThrow({ where: { id: failed.mediaId } })).state).toBe('FAILED');
    await expect(service.create(author, 'req', withCover('failed-image', failed.mediaId), key())).rejects.toThrow(/cover/u);
    expect(row).toMatchObject({ assetScope: 'BLOG', productId: null, state: 'READY' });
    expect((await service.mediaOptions()).some(option => option.id === id)).toBe(true);
    const draft = await service.create(author, 'req', article, key());
    expect(draft.bodyHtml).toContain('alt="نمودار آزمایشی"');
    expect(await prisma.blogBodyImage.count({ where: { postId: draft.id, mediaId: id } })).toBe(1);
    await expect(assets.archive('BLOG', publisher, key(), id, { expectedVersion: row.version })).rejects.toMatchObject({ status: 404 });
    await expect(assets.archive('BLOG', author, key(), id, { expectedVersion: row.version })).rejects.toMatchObject({ response: { code: 'MEDIA_IN_USE' } });

    await prisma.productMedia.update({ where: { id }, data: { createdAt: new Date('2020-01-01') } });
    const cleanup = new ProductMediaCleanupService(prisma, storage);
    const archived = await service.transition(publisher, editor, 'req', draft.id, { action: 'archive', expectedVersion: draft.version }, key());
    await cleanup.sweep();
    const restored = await service.transition(publisher, editor, 'req', draft.id, { action: 'publish', expectedVersion: archived.version }, key());
    expect((await service.listPublic(1)).items.find(post => post.slug === draft.slug)?.cardCover).toMatchObject({ width: 480, alt: 'کاور آزمایشی' });
    const unpublished = await service.transition(publisher, editor, 'req', draft.id, { action: 'unpublish', expectedVersion: restored.version }, key());
    const bodyOnly = await service.update(author, writer, 'req', draft.id, unpublished.version, { ...article, coverMediaId: null, coverAlt: null }, key());
    await cleanup.sweep();
    expect((await prisma.productMedia.findUniqueOrThrow({ where: { id } })).state).toBe('READY');
    await service.update(author, writer, 'req', draft.id, bodyOnly.version, input('blog-media'), key());
    await cleanup.sweep();
    expect((await prisma.productMedia.findUniqueOrThrow({ where: { id } })).state).toBe('ARCHIVED');
    await expect(service.create(author, 'req', { ...article, slug: `${article.slug}-archived` }, key())).rejects.toThrow(/available/u);
  });

  it.each([
    ['BLOG', 'attach'],
    ['BLOG', 'archive'],
    ['PRODUCT', 'attach'],
    ['PRODUCT', 'archive'],
  ] as const)('protects %s references with a stale %s snapshot', async (assetScope, first) => {
    const suffix = `race-${assetScope.toLowerCase()}-${first}`;
    const fresh = await prisma.productMedia.create({ data: {
      assetScope, productId: assetScope === 'PRODUCT' ? productId : null,
      kind: 'IMAGE', state: 'READY', position: 0, altText: 'تصویر آزمایش',
      objectKey: `blog-${run}/${suffix}`, originalFilename: 'race.webp', declaredMime: 'image/webp', declaredBytes: 1n,
      bytes: 1n, width: 1, height: 1, detectedMime: 'image/webp', checksumSha256: 'a'.repeat(64),
      createdById: author, uploadExpiresAt: new Date(),
      renditions: { create: { purpose: 'CARD', format: 'webp', width: 1, height: 1, bytes: 1n, checksumSha256: 'a'.repeat(64), objectKey: `blog-${run}/${suffix}.webp` } },
    } });
    const read = transactionSignal();
    const resume = transactionSignal();
    const pauseAfterRead = async () => { read.resolve(); await resume.promise; };
    const delayed = prisma.$extends({ query: { productMedia: {
      async findMany({ args, query }) {
        const rows = await query(args);
        if (first === 'attach') await pauseAfterRead();
        return rows;
      },
      async findFirst({ args, query }) {
        const row = await query(args);
        if (first === 'archive') await pauseAfterRead();
        return row;
      },
    } } }) as unknown as PrismaService;

    const delayedIdempotency = new CatalogIdempotencyService(delayed);
    const delayedAssets = new IndependentImagesService(delayed, delayedIdempotency, audit, policy, storage);
    const delayedMedia = new MediaService(delayed, audit, delayedIdempotency, storage, { enqueue: async () => undefined }, policy);
    const delayedBlog = new BlogService(delayed, audit);
    const options = input(suffix, { bodyHtml: `${body}<img data-media-id="${fresh.id}" alt="تصویر آزمایش">` });
    const attach = () => (first === 'attach' ? delayedBlog : service).create(author, 'req', options, key());
    const archive = () => assetScope === 'BLOG'
      ? (first === 'archive' ? delayedAssets : assets).archive('BLOG', author, key(), fresh.id, { expectedVersion: fresh.version })
      : (first === 'archive' ? delayedMedia : mediaService).archive(author, key(), productId, fresh.id, { expectedVersion: fresh.version });
    const lead = (first === 'attach' ? attach() : archive()).catch((error: unknown) => error);
    try {
      await Promise.race([read.promise, lead.then(() => { throw new Error('Transaction finished before the media read was paused.'); })]);
      await (first === 'attach' ? archive() : attach());
    } finally {
      resume.resolve();
      const error = await lead;
      expect(error).toMatchObject({ status: 409 });
    }
    const current = await prisma.productMedia.findUniqueOrThrow({ where: { id: fresh.id }, include: { _count: { select: { blogBodyReferences: true } } } });
    expect(current.state).toBe(first === 'attach' ? 'ARCHIVED' : 'READY');
    expect(current._count.blogBodyReferences).toBe(first === 'attach' ? 0 : 1);
  });

  it('unpublish and archive remove the article from public reads and the sitemap source', async () => {
    const post = await service.create(author, 'req', input('gone'), key());
    const live = await service.transition(publisher, editor, 'req', post.id, { action: 'publish', expectedVersion: 1 }, key());
    const archived = await service.transition(publisher, editor, 'req', post.id, { action: 'archive', expectedVersion: live.version }, key());
    expect(archived.status).toBe('ARCHIVED');
    await expect(service.getPublic(post.slug)).rejects.toThrow();
    expect((await service.listPublic(1)).items.some(item => item.slug === post.slug)).toBe(false);
    expect((await service.sitemapRows()).some(row => row.slug === post.slug)).toBe(false);
  });
});
