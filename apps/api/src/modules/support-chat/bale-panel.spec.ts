import { randomUUID } from 'node:crypto';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import type { RedisClient } from '../redis/redis.client';
import { BaleOperatorGuard, type BaleOperatorPrincipal } from './bale-operator.guard';
import { historyCursor, operatorSlot, pageCursor, parseCursor, parseHistoryCursor, parsePresence, parseReply,
  publicGeneration, requireThreadId, revision } from './bale-panel.contract';
import { BalePanelController } from './bale-panel.controller';
import { BalePanelService } from './bale-panel.service';

const id = randomUUID();
const pairs = [{ senderId: '17', chatId: '18' }, { senderId: '27', chatId: '28' }] as const;
const op: BaleOperatorPrincipal = { slot: 1, sessionKey: 's', operatorKey: 'a', operatorKeys: ['a', 'b'], pairs, notBefore: new Date(0), panelRevision: 'test-scope' };
const contactMarker = 'b'.repeat(64);
const generation = publicGeneration(op, id, contactMarker);
const head = { generation, contactMarker, customerId: randomUUID(), latestId: randomUUID(), latestAt: new Date(), firstReplyId: null,
  messageCount: 2n, name: null, mobile: null };
const input = { text: ' پاسخ ', clientMessageId: randomUUID(), expectedRevision: revision(id, head), expectedGeneration: generation };

function fixture(...rows: unknown[][]) {
  const read = vi.fn();
  rows.forEach(entries => read.mockResolvedValueOnce(entries));
  const write = vi.fn().mockResolvedValue(1);
  const audit = { record: vi.fn() };
  const transaction = vi.fn(async cb => cb({ $queryRaw: read, $executeRaw: write }));
  const db = { $queryRaw: read, $transaction: transaction };
  const redis = { pttl: vi.fn().mockResolvedValue(-2), eval: vi.fn().mockResolvedValue(100) };
  const panel = new BalePanelService(db as unknown as PrismaService, redis as unknown as RedisClient, audit as unknown as AuditLogService);
  return { panel, redis, read, write, transaction, audit, controller: new BalePanelController(panel) };
}

describe('operator panel scope', () => {
  it('pins guard and rejects unknown query, nested cursors, untrusted identity, text and scope', async () => {
    const { controller, read, transaction } = fixture();
    expect(Reflect.getMetadata(GUARDS_METADATA, BalePanelController)).toContain(BaleOperatorGuard);
    await expect(controller.queue(op, { slot: '2' })).rejects.toMatchObject({ status: 400 });
    await expect(controller.thread(op, id, { before: ['invalid'] })).rejects.toMatchObject({ status: 400 });
    await expect(controller.presence(op, id, { typing: true, operator: 2 })).rejects.toMatchObject({ status: 400 });
    await expect(controller.reply(op, id, { ...input, threadId: 'another' })).rejects.toMatchObject({ status: 400 });
    expect(read).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    for (const invalid of ['', ' ', 'x'.repeat(2001), '\u0000']) expect(() => parseReply({ ...input, text: invalid })).toThrow();
    for (const invalid of [null, [], { typing: 1 }, { typing: true, text: 'draft' }]) expect(() => parsePresence(invalid)).toThrow();
    for (const invalid of ['..', 'id', id + 'x']) expect(() => requireThreadId(invalid)).toThrow();
    expect(parseReply(input).content).toBe('پاسخ');
    expect(parsePresence({ typing: false, expectedGeneration: generation })).toEqual({ typing: false, expectedGeneration: generation });
    expect(() => parseReply({ ...input, expectedRevision: 'history' })).toThrow();
  });

  it('pins cursor to scope and page order; enforces canonical and bounded encoding', () => {
    const cursor = pageCursor('queue', head.latestAt, id);
    expect(parseCursor(cursor, 'queue')).toEqual({ stamp: head.latestAt.toISOString(), id });
    expect(parseCursor(undefined, id)).toBeNull();
    for (const invalid of ['=', 'x'.repeat(161), cursor + '==', '', pageCursor(id, head.latestAt, id)]) {
      expect(() => parseCursor(invalid, 'queue')).toThrow();
    }
    expect(revision(id, head)).not.toBe(revision(id, { ...head, firstReplyId: randomUUID() }));
    expect(revision(id, head)).not.toBe(revision(randomUUID(), head));
    const history = historyCursor(id, generation, head.latestAt, id);
    expect(parseHistoryCursor(history, id)).toEqual({ stamp: head.latestAt.toISOString(), id, generation });
    expect(() => parseHistoryCursor(history, randomUUID())).toThrow();
    expect(() => parseHistoryCursor(history + '==', id)).toThrow();
    expect(generation).not.toContain(contactMarker);
    expect(publicGeneration(op, id, contactMarker)).toBe(generation);
    expect(publicGeneration(op, id, 'c'.repeat(64))).not.toBe(generation);
  });

  it('attributes only exact private pairs, pseudonyms and channel prefixes', () => {
    expect(operatorSlot('bale:17:18:2', op)).toBe(1);
    expect(operatorSlot('bale:27:28:3', op)).toBe(2);
    expect(operatorSlot('operator:panel:v1:1:a:' + randomUUID(), op)).toBe(1);
    for (const key of [null, 'bale:17:28:1', 'operator:xyz', 'operator:panel:v1:1:b:' + randomUUID()]) {
      expect(operatorSlot(key, op)).toBeNull();
    }
  });

  it('limits queue, emits an opaque cursor and excludes private identifiers from public response keys', async () => {
    const rows = Array.from({ length: 26 }, () => ({ id: randomUUID(), sender: 'OPERATOR', latestAt: head.latestAt,
      clientKey: 'bale:17:18:5', name: null, mobile: 'not for queue' }));
    const { controller } = fixture(rows, []);
    const { data } = await controller.queue(op, {});
    expect(data.threads).toHaveLength(25);
    expect(data.threads[0]).toEqual({ id: rows[0].id, latestAt: head.latestAt, name: null, lastSender: 'OPERATOR', operatorSlot: 1 });
    expect(parseCursor(data.nextCursor, 'queue')?.id).toBe(rows[24].id);
    expect((await controller.queue(op, { cursor: data.nextCursor })).data).toEqual({ threads: [], nextCursor: null });
    expect(JSON.stringify(data)).not.toMatch(/mobile|clientKey|bale:/);
  });

  it('prevents stale replies, enforces per-thread budget, and fails closed under loss of arbitration', async () => {
    const overloaded = fixture([{ id }], [head], [], [{ count: 12n }]);
    await expect(overloaded.panel.reply(op, id, input)).rejects.toMatchObject({ status: 429 });
    expect(overloaded.write).not.toHaveBeenCalled();
    const competing = fixture([{ id }], [head], [], [{ count: 1n }]);
    competing.write.mockResolvedValueOnce(0);
    await expect(competing.panel.reply(op, id, input)).rejects.toMatchObject({ status: 409 });
    expect(competing.audit.record).not.toHaveBeenCalled();
    const stale = fixture([{ id }], [{ ...head, messageCount: 3n }], []);
    await expect(stale.panel.reply(op, id, input)).rejects.toMatchObject({ status: 409 });
    expect(stale.write).not.toHaveBeenCalled();
  });

  it('never sends customer fields to presence, and does not report successful presence when Redis is unavailable', async () => {
    const { controller, redis } = fixture([{ contactMarker }], [{ contactMarker }], [], [head], []);
    expect(await controller.presence(op, id, { typing: true, expectedGeneration: generation })).toEqual({ data: { peerTyping: true } });
    expect(redis.eval.mock.calls[0][0]).toContain("'PX', 12000");
    expect(redis.eval.mock.calls[0].join(':')).not.toContain(id);
    redis.eval.mockRejectedValueOnce(new Error('private connection error'));
    await expect(controller.presence(op, id, { typing: false, expectedGeneration: generation })).rejects.toMatchObject({ status: 503 });
    await expect(controller.presence(op, id, { typing: true, expectedGeneration: generation })).rejects.toMatchObject({ status: 404 });
    expect(redis.eval).toHaveBeenCalledTimes(2);
    expect((await controller.thread(op, id, {})).data.peerTyping).toBe(false);
  });

  it('rejects stale generation before reading history, replaying reply or setting presence', async () => {
    const old = randomUUID();
    const history = fixture([head]);
    await expect(history.panel.thread(op, id, historyCursor(id, old, head.latestAt, id))).rejects.toMatchObject({ status: 404 });
    expect(history.read).toHaveBeenCalledTimes(1);
    const reply = fixture([{ id }], [head], []);
    await expect(reply.panel.reply(op, id, { ...input, expectedGeneration: old })).rejects.toMatchObject({ status: 404 });
    expect(reply.read).toHaveBeenCalledTimes(2);
    expect(reply.write).not.toHaveBeenCalled();
    const presence = fixture([{ contactMarker }]);
    await expect(presence.panel.presence(op, id, { typing: true, expectedGeneration: old })).rejects.toMatchObject({ status: 404 });
    expect(presence.redis.eval).not.toHaveBeenCalled();
    const allowed = await fixture([head], []).panel.thread(op, id);
    expect(allowed.generation).toBe(generation);
    expect(JSON.stringify(allowed)).not.toContain(contactMarker);
  });

  it('uses the current guarded episode for optional private image bytes and returns no private data in transcript', async () => {
    const flags = ['SUPPORT_CHAT_IMAGE_ENABLED','SUPPORT_CHAT_ENABLED','SUPPORT_CHAT_LAUNCHER_COMMISSIONED','SUPPORT_CHAT_CONTACT_REQUIRED',
      'SUPPORT_CHAT_BALE_OUTBOX_ENABLED','SUPPORT_CHAT_BALE_PANEL_ENABLED','SUPPORT_CHAT_BALE_OPERATOR_COORDINATION'];
    flags.forEach(flag => vi.stubEnv(flag, 'true'));
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
    try {
      const imageId = randomUUID();
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
      const row = { id: imageId, content: 'تصویر خصوصی', sender: 'CUSTOMER', createdAt: head.latestAt, clientKey: 'image:' + imageId, hasImage: true };
      const f = fixture([head], [row], [{ bytes }], []);
      const transcript = await f.controller.thread(op, id, {});
      expect(transcript.data.imagesAvailable).toBe(true);
      expect(transcript.data.messages[0]).toMatchObject({ id: imageId, hasImage: true });
      expect(JSON.stringify(transcript)).not.toContain(bytes.toString('base64'));
      await expect(f.controller.image(op, id, imageId, { ownerId: 'other' })).rejects.toMatchObject({ status: 400 });
      expect((await f.controller.image(op, id, imageId, {})).data).toEqual({ mime: 'image/jpeg', imageBase64: bytes.toString('base64') });
      expect(f.audit.record).toHaveBeenCalledWith({ action: 'bale.panel.image-read', entityType: 'SupportChatMessage', entityId: imageId, metadata: { slot: op.slot } });
      await expect(f.controller.image(op, id, imageId, {})).rejects.toMatchObject({ status: 404 });
      vi.stubEnv('SUPPORT_CHAT_IMAGE_ENABLED', 'false');
      await expect(f.controller.image(op, id, imageId, {})).rejects.toMatchObject({ status: 404 });
    } finally { vi.unstubAllEnvs(); }
  });

  it('commits status, reply and audit together without returning the audit key, despite presence cleanup failure', async () => {
    const row = { id: randomUUID(), sender: 'OPERATOR', content: 'پاسخ', createdAt: new Date(), clientKey: 'operator:panel:v1:1:a:k' };
    const { controller, redis, audit, write } = fixture([{ id }], [head], [], [{ count: 0n }], [row]);
    redis.eval.mockRejectedValueOnce(new Error('cleanup'));
    expect((await controller.reply(op, id, input)).data.message).toEqual({
      id: row.id, text: 'پاسخ', sender: 'OPERATOR', createdAt: row.createdAt, operatorSlot: 1,
    });
    expect(write.mock.calls[0]).toContain('27');
    expect(write.mock.calls[0]).toContain('28');
    expect(audit.record.mock.calls[0][0].metadata).toEqual({ slot: 1, followUp: false });
    expect(JSON.stringify(audit.record.mock.calls[0][0])).not.toContain('پاسخ');
  });
});
