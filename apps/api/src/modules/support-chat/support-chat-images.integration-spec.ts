import { randomInt, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import type { RateLimitService } from '../auth/rate-limit.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import type { RedisClient } from '../redis/redis.client';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { BalePanelService } from './bale-panel.service';
import { readPanelConfig } from './bale-operator-init';
import { SupportChatImageService } from './support-chat-images';
import { SupportChatController } from './support-chat.controller';

describe.sequential('private support image lifecycle on an isolated PostgreSQL', () => {
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const limits = { enforce: vi.fn().mockResolvedValue({}) } as unknown as RateLimitService;
  const scanner = { scan: vi.fn().mockResolvedValue('CLEAN') };
  const service = new SupportChatImageService(prisma, limits, scanner, audit, readPanelConfig);
  const slots = [{ senderId: '1001', chatId: '2001' }, { senderId: '1002', chatId: '2002' }] as const;
  const before = new Date(Date.now() - 60000);
  const operator = { slot: 1, sessionKey: 'synthetic', operatorKey: 'a'.repeat(64),
    operatorKeys: ['a'.repeat(64), 'b'.repeat(64)], pairs: slots, notBefore: before, panelRevision: 'c'.repeat(64) } satisfies BaleOperatorPrincipal;
  const panel = new BalePanelService(prisma, {} as RedisClient, audit);
  const ids: string[] = [];
  const threads: string[] = [];
  const staffId = () => ids[1];
  let connected = false;
  let configDirectory: string | undefined;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    for (const flag of ['SUPPORT_CHAT_IMAGE_ENABLED','SUPPORT_CHAT_ENABLED','SUPPORT_CHAT_LAUNCHER_COMMISSIONED','SUPPORT_CHAT_CONTACT_REQUIRED',
      'SUPPORT_CHAT_BALE_OUTBOX_ENABLED','SUPPORT_CHAT_BALE_PANEL_ENABLED','SUPPORT_CHAT_BALE_OPERATOR_COORDINATION']) vi.stubEnv(flag, 'true');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
    // Exercise the actual production-style private panel verifier using an
    // isolated owner-only temporary file. Scanner and limits remain local
    // test doubles and no provider transport is initialized.
    configDirectory = await mkdtemp(join(tmpdir(), 'support-image-integration-'));
    const configFile = join(configDirectory, 'panel.json');
    await writeFile(configFile, JSON.stringify({
      botUsername: 'Iraniyaragh_bot', verificationKeyHex: Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString('hex'),
      operators: slots,
    }), { mode: 0o600 });
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PRODUCT_MEDIA_SCANNER_HOST', 'synthetic-scanner-not-used');
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_SECRET_FILE', configFile);
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_CUTOVER', before.toISOString());
    const config = await readPanelConfig();
    expect(config).not.toBeNull();
    operator.panelRevision = config!.revision;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (connected) {
      const messages = await prisma.supportChatMessage.findMany({ where: { conversationId: { in: threads } }, select: { id: true } });
      const messageIds = messages.map(row => row.id);
      await prisma.auditLog.deleteMany({ where: { entityType: 'SupportChatMessage', entityId: { in: messageIds } } });
      await prisma.supportChatNotice.deleteMany({ where: { sourceMessageId: { in: messageIds } } });
      await prisma.supportChatMessage.deleteMany({ where: { id: { in: messageIds } } }); // attachment FK cascade
      await prisma.supportConversation.deleteMany({ where: { id: { in: threads } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
      await prisma.$disconnect();
    }
    if (configDirectory) await rm(configDirectory, { recursive: true, force: true });
  });

  async function customer(register = true) {
    const mobile = '+989' + randomInt(100000000, 900000000);
    const owner = await prisma.user.create({ data: { status: 'ACTIVE', mobile, createdAt: before, isMobileVerified: true, mobileVerifiedAt: new Date() } });
    ids.push(owner.id);
    const thread = randomUUID();
    await prisma.supportConversation.create({ data: { id: thread, ownerId: owner.id,
      contactName: register ? 'مشتری آزمایشی' : null, contactMobile: register ? mobile : null } });
    threads.push(thread);
    return { id: owner.id, thread };
  }

  const payload = async (key = randomUUID(), background = '#ffffff') => ({
    clientKey: key, mime: 'image/png', imageBase64: (await sharp({ create: { width: 64, height: 48, channels: 3, background } }).png().toBuffer()).toString('base64'),
  });

  it('commits only a sanitized image, one generic notice, and an account-bound reference; fails closed for stale panel and owner', async () => {
    const owner = await customer();
    const other = await customer();
    const unregistered = await customer(false);
    const body = await payload();
    await expect(service.append(unregistered.id, body)).rejects.toMatchObject({ status: 409 });
    const created = await service.append(owner.id, body);
    expect(created.hasImage).toBe(true);
    const retry = await service.append(owner.id, body);
    expect(retry.id).toBe(created.id);
    await expect(service.append(owner.id, await payload(body.clientKey, '#000000'))).rejects.toMatchObject({ status: 409 });
    const message = await prisma.supportChatMessage.findUniqueOrThrow({ where: { id: created.id }, include: { image: true, notices: true } });
    expect(message.baleTextRoutingVersion).toBeNull();
    expect(message.balePanelContactGeneration).toMatch(/^[0-9a-f]{64}$/);
    expect(message.notices).toHaveLength(1);
    expect(message.image).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { action: 'support.image.append', entityId: created.id } })).toBe(1);
    const ownerImage = await service.ownerImage(owner.id, created.id);
    expect(ownerImage.mime).toBe('image/jpeg');
    expect(await service.staffImage(staffId(), owner.thread, created.id)).toEqual(ownerImage);
    expect(await panel.image(operator, owner.thread, created.id)).toEqual(ownerImage);
    await expect(service.ownerImage(other.id, created.id)).rejects.toMatchObject({ status: 404 });
    await expect(service.staffImage(staffId(), other.thread, created.id)).rejects.toMatchObject({ status: 404 });
    await expect(panel.image(operator, other.thread, created.id)).rejects.toMatchObject({ status: 404 });
    await expect(panel.image({ ...operator, panelRevision: 'd'.repeat(64) }, owner.thread, created.id)).rejects.toMatchObject({ status: 404 });
    const projection = await new SupportChatController(prisma).messages({ userId: owner.id } as AuthPrincipalContext);
    expect(projection.data.messages.at(-1)).toMatchObject({ id: created.id, hasImage: true });
    expect(projection.data).toMatchObject({ imageUploadAvailable: true });
    expect(JSON.stringify(projection)).not.toContain(ownerImage.imageBase64);
    await prisma.user.update({ where: { id: owner.id }, data: { isMobileVerified: false, mobileVerifiedAt: null } });
    await expect(service.ownerImage(owner.id, created.id)).rejects.toMatchObject({ status: 404 });
    await expect(panel.image(operator, owner.thread, created.id)).rejects.toMatchObject({ status: 404 });
    vi.stubEnv('SUPPORT_CHAT_IMAGE_ENABLED', 'false');
    await expect(service.append(other.id, body)).rejects.toMatchObject({ status: 404 });
    await expect(service.staffImage(staffId(), owner.thread, created.id)).rejects.toMatchObject({ status: 404 });
    vi.stubEnv('SUPPORT_CHAT_IMAGE_ENABLED', 'true');
  });

  it('serializes an exact retry across application instances and stops at conversation capacity', async () => {
    const owner = await customer();
    const request = await payload();
    const peer = new SupportChatImageService(prisma, limits, scanner, audit, readPanelConfig);
    const [a, b] = await Promise.all([service.append(owner.id, request), peer.append(owner.id, request)]);
    expect(a.id).toBe(b.id);
    expect(await prisma.supportChatNotice.count({ where: { sourceMessageId: a.id } })).toBe(1);
    const first = await prisma.supportChatImage.findUniqueOrThrow({ where: { messageId: a.id } });
    for (let n = 0; n < 9; n++) {
      const id = randomUUID();
      await prisma.supportChatMessage.create({ data: { id, conversationId: owner.thread,
        sender: 'CUSTOMER', content: 'ظرفیت آزمایشی', clientKey: 'image:' + randomUUID(), createdAt: before } });
      await prisma.supportChatImage.create({ data: { ...first, messageId: id } });
    }
    const beforeCount = await prisma.supportChatMessage.count({ where: { conversationId: owner.thread } });
    await expect(service.append(owner.id, await payload())).rejects.toMatchObject({ status: 409 });
    expect(await prisma.supportChatMessage.count({ where: { conversationId: owner.thread } })).toBe(beforeCount);
  });
});
