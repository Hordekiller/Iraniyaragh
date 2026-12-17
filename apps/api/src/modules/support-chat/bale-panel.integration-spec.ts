import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { provideRedisClient } from '../redis/redis.provider';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { BalePanelService } from './bale-panel.service';
import { deliverOneOperatorStatus, operatorStatusReference } from './support-chat-bale-operator-status';
import { SupportChatBaleAdapter } from './support-chat-bale.adapter';
import { SupportChatController } from './support-chat.controller';

describe.sequential('Bale operator panel: isolated PostgreSQL and Redis', () => {
  const prisma = new PrismaService();
  const redis = provideRedisClient(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { keyPrefix: `test:${randomUUID()}:` });
  const audit = new AuditLogService(prisma);
  const panel = new BalePanelService(prisma, redis, audit);
  const web = new SupportChatController(prisma);
  const userIds: string[] = [];
  const threadIds: string[] = [];
  const eventIds: string[] = [];
  const notBefore = new Date(Date.now() - 60000);
  const now = new Date(Date.now() - 1000);
  const old = new Date(notBefore.getTime() - 1);
  const num = () => String(randomInt(1000000000, 9000000000));
  const pairs = [{ senderId: num(), chatId: num() }, { senderId: num(), chatId: num() }] as const;
  const operatorKeys = ['a'.repeat(64), 'b'.repeat(64)] as const;
  const actor = (slot: 1 | 2): BaleOperatorPrincipal => ({
    slot, pairs, operatorKeys, operatorKey: operatorKeys[slot - 1], sessionKey: randomUUID(), notBefore,
  });
  const a = actor(1);
  const b = actor(2);
  const body = (expectedRevision: string, text = 'پاسخ آزمایشی پنل') => ({ expectedRevision, text, clientMessageId: randomUUID() });
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
    vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED', 'false');
    vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (connected) {
      const messages = await prisma.supportChatMessage.findMany({ where: { conversationId: { in: threadIds } }, select: { id: true } });
      const ids = messages.map(m => m.id);
      await prisma.supportChatNotice.deleteMany({ where: { sourceMessageId: { in: ids } } });
      await prisma.supportChatProviderEvent.deleteMany({ where: { senderId: pairs[1].senderId, eventId: { in: eventIds } } });
      await prisma.auditLog.deleteMany({ where: { entityType: 'SupportChatMessage', entityId: { in: ids } } });
      await prisma.supportChatMessage.deleteMany({ where: { id: { in: ids } } });
      await prisma.supportConversation.deleteMany({ where: { id: { in: threadIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.$disconnect();
    }
    await redis.quit();
  });

  async function seed(createdAt = now) {
    const id = randomUUID();
    const mobile = '+989' + String(randomInt(100000000, 900000000));
    const owner = await prisma.user.create({ data: { status: 'ACTIVE', mobile, createdAt: old, isMobileVerified: true, mobileVerifiedAt: now } });
    userIds.push(owner.id);
    const customer = { userId: owner.id } as AuthPrincipalContext;
    await prisma.supportConversation.create({ data: { id, ownerId: owner.id, contactName: 'تست پنل', contactMobile: mobile } });
    threadIds.push(id);
    const source = await prisma.supportChatMessage.create({ data: { id: randomUUID(), conversationId: id,
      clientKey: randomUUID(), sender: 'CUSTOMER', createdAt, content: 'پیام آزمایشی' } });
    return { id, mobile, customer, source };
  }

  it('filters pre-launch threads, scopes history cursors and omits stale contact snapshots', async () => {
    const { id, customer } = await seed(old);
    expect((await panel.queue(a)).threads.some(t => t.id === id)).toBe(false);
    await expect(panel.thread(a, id)).rejects.toMatchObject({ status: 404 });
    await expect(panel.presence(a, id, { typing: true })).rejects.toMatchObject({ status: 404 });
    await expect(panel.reply(a, id, body('f'.repeat(64)))).rejects.toMatchObject({ status: 404 });
    await prisma.supportChatMessage.createMany({ data: Array.from({ length: 51 }, (_, n) => ({
      id: randomUUID(), conversationId: id, clientKey: randomUUID(), sender: 'CUSTOMER', createdAt: notBefore, content: 'تازه ' + n,
    })) });
    const page = await panel.thread(a, id);
    const earlier = await panel.thread(a, id, page.nextBefore!);
    expect(page.messages).toHaveLength(50);
    expect(earlier.messages).toHaveLength(1);
    expect(earlier.revision).toBe('history');
    expect(new Set([...page.messages, ...earlier.messages].map(m => m.id)).size).toBe(51);
    expect(JSON.stringify([page, earlier])).not.toContain('پیام آزمایشی');
    await expect(panel.thread(a, randomUUID(), page.nextBefore!)).rejects.toMatchObject({ status: 400 });
    await prisma.user.update({ where: { id: customer.userId }, data: { isMobileVerified: false, mobileVerifiedAt: null } });
    const inaccessible = async () => {
      expect((await panel.queue(a)).threads.some(t => t.id === id)).toBe(false);
      await expect(panel.thread(a, id)).rejects.toMatchObject({ status: 404 });
      await expect(panel.presence(a, id, { typing: true })).rejects.toMatchObject({ status: 404 });
      await expect(panel.reply(a, id, body(page.revision))).rejects.toMatchObject({ status: 404 });
    };
    await inaccessible();
    await prisma.user.update({ where: { id: customer.userId }, data: { isMobileVerified: true, mobileVerifiedAt: now } });
    await prisma.supportConversation.update({ where: { id }, data: { contactMobile: '+989000000000' } });
    await inaccessible();
    await prisma.supportConversation.update({ where: { id }, data: { contactMobile: null, contactName: null } });
    await inaccessible();
  });

  it('separates typing by session and chat, clears it on a committed reply, and never saves a draft', async () => {
    const { id } = await seed();
    const other = await seed();
    const freshA = actor(1);
    await panel.presence(freshA, id, { typing: true });
    await panel.presence(a, id, { typing: false });
    expect((await panel.thread(a, id)).peerTyping).toBe(false);
    expect((await panel.thread(b, id)).peerTyping).toBe(true);
    expect((await panel.thread(b, other.id)).peerTyping).toBe(false);
    const detail = await panel.thread(freshA, id);
    expect(detail.messages).toHaveLength(1);
    const answer = await panel.reply(freshA, id, body(detail.revision));
    expect((await panel.thread(b, id)).peerTyping).toBe(false);
    const send = vi.fn().mockResolvedValue('100');
    expect(await deliverOneOperatorStatus(prisma, pairs, send)).toBe('delivered');
    const status = send.mock.calls[0][0];
    expect(status.chatId).toBe(pairs[1].chatId);
    expect(operatorStatusReference(status.text)).toBe(true);
    expect(status.text).not.toContain(answer.message.text);
    expect(status.text).not.toContain('تست پنل');
  });

  it('serializes competing operators, supports a deliberate peer follow-up, and does not repeat either audit or send', async () => {
    const { id, customer, mobile } = await seed();
    const detail = await panel.thread(a, id);
    expect(detail).toMatchObject({ id, name: 'تست پنل', mobile });
    const request = body(detail.revision);
    const race = await Promise.allSettled([panel.reply(a, id, request), panel.reply(b, id, request)]);
    expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.find(r => r.status === 'rejected')?.reason).toMatchObject({ status: 409 });
    const [winner, peer] = race[0].status === 'fulfilled' ? [a, b] : [b, a];
    const current = await panel.thread(peer, id);
    expect(current.messages.at(-1)?.operatorSlot).toBe(winner.slot);
    const follow = await panel.reply(peer, id, { ...request, text: 'توضیح تکمیلی', expectedRevision: current.revision });
    expect(follow.message.operatorSlot).toBe(peer.slot);
    const retry = await panel.reply(winner, id, request);
    expect(retry.message.id).toBe(current.messages.at(-1)?.id);
    await expect(panel.reply(winner, id, { ...request, text: 'بدنه متفاوت' })).rejects.toMatchObject({ status: 409 });
    const view = await web.messages(customer);
    expect(view.data.messages.map(m => m.content)).toEqual(['پیام آزمایشی', request.text, 'توضیح تکمیلی']);
    const logs = await prisma.auditLog.findMany({ where: { action: 'bale.panel.reply', entityId: { in: [follow.message.id, retry.message.id] } } });
    expect(logs).toHaveLength(2);
    expect(logs.map(row => row.metadata)).toEqual(expect.arrayContaining([
      { slot: winner.slot, followUp: false }, { slot: peer.slot, followUp: true },
    ]));
    expect(JSON.stringify(logs)).not.toContain(mobile);
    expect(JSON.stringify(view)).not.toMatch(/operatorSlot|clientKey|panel:v1/);
    expect(JSON.stringify(await panel.thread(a, id))).not.toMatch(/clientKey|operatorKey|panel:v1/);
    expect(await prisma.supportChatBaleOperatorStatus.count({ where: { replyMessageId: { in: [follow.message.id, retry.message.id] } } })).toBe(1);
  });

  it('lets the direct adapter and the panel compete for the same first claim, not two customer-visible replies', async () => {
    const { id, source, customer } = await seed();
    const providerMessageId = num();
    const eventId = num();
    eventIds.push(eventId);
    await prisma.supportChatNotice.create({ data: { id: randomUUID(), sourceMessageId: source.id, kind: 'RECIPIENT',
      state: 'DELIVERED', operatorSenderId: pairs[1].senderId, operatorChatId: pairs[1].chatId, providerMessageId } });
    const adapter = new SupportChatBaleAdapter(prisma, pairs[1], { sendNotification: vi.fn() }, null, pairs);
    const posted = { ...pairs[1], chatType: 'private', eventId, replyToProviderMessageId: providerMessageId, text: 'پاسخ مستقیم' };
    const request = body((await panel.thread(a, id)).revision);
    const [inline, direct] = await Promise.allSettled([panel.reply(a, id, request), adapter.acceptAuthenticatedReply(posted)]);
    expect(direct).toMatchObject({ status: 'fulfilled', value: inline.status === 'fulfilled' ? 'duplicate' : 'posted' });
    if (inline.status === 'rejected') expect(inline.reason).toMatchObject({ status: 409 });
    expect(await adapter.acceptAuthenticatedReply(posted)).toBe('duplicate');
    expect((await web.messages(customer)).data.messages).toHaveLength(2);
    const updated = await panel.thread(b, id);
    expect(updated.messages.at(-1)?.operatorSlot).toBe(inline.status === 'fulfilled' ? 1 : 2);
    await panel.reply(inline.status === 'fulfilled' ? b : a, id, body(updated.revision, 'پاسخ بعدی'));
    expect((await web.messages(customer)).data.messages).toHaveLength(3);
  });

  it('rolls back failed audit, rejects stale customer revisions and resolves concurrent identical retries once', async () => {
    const { id, customer } = await seed();
    const first = body((await panel.thread(a, id)).revision);
    vi.spyOn(audit, 'record').mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(panel.reply(a, id, first)).rejects.toThrow('Audit unavailable');
    expect((await panel.thread(a, id)).revision).toBe(first.expectedRevision);
    await web.append(customer, { clientKey: randomUUID(), content: 'سؤال جدید' });
    await expect(panel.reply(a, id, first)).rejects.toMatchObject({ status: 409 });
    const request = body((await panel.thread(a, id)).revision);
    const accepted = await Promise.all([panel.reply(a, id, request), panel.reply(a, id, request)]);
    expect(accepted[0]).toEqual(accepted[1]);
    expect((await web.messages(customer)).data.messages).toHaveLength(3);
  });
});
