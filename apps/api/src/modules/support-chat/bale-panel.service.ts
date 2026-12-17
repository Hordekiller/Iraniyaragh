import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit-log.service';
import { PrismaService } from '../../database/prisma.service';
import { REDIS_CLIENT, type RedisClient } from '../redis/redis.client';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { operatorSlot, pageCursor, type PanelHead, parseCursor, parsePresence, parseReply, requireThreadId, revision } from './bale-panel.contract';

type Message = {
  id: string;
  sender: 'CUSTOMER' | 'OPERATOR';
  clientKey: string;
  content: string;
  createdAt: Date;
};
type Thread = Pick<Message, 'id' | 'clientKey' | 'sender'> & { latestAt: Date; name: string | null };
const THREADS = 25;
const MESSAGES = 50;
const stale = () => new ConflictException('Refresh this conversation before sending another reply.');

// TIMESTAMP(3) columns store UTC without an offset. Do not let the database session's timezone shift the cutover.
const utc = (date: Date) => date.toISOString().slice(0, 23);
const verified = Prisma.sql`u."status" = 'ACTIVE' AND u."deletedAt" IS NULL AND u."isMobileVerified"
  AND c."contactMobile" = u."mobile" AND NULLIF(BTRIM(c."contactName"), '') IS NOT NULL`;

function project(row: Message, op: BaleOperatorPrincipal) {
  return { id: row.id, createdAt: row.createdAt, text: row.content, sender: row.sender,
    operatorSlot: row.sender === 'OPERATOR' ? operatorSlot(row.clientKey, op) : null };
}

// Redis contains no customer data, drafts, Bale IDs or raw tokens. A stale page cannot clear a newer session.
const markPresence = `
if ARGV[1] == '1' then
  redis.call('SET', KEYS[1], ARGV[2], 'PX', 12000)
elseif redis.call('GET', KEYS[1]) == ARGV[2] then
  redis.call('DEL', KEYS[1])
end
return redis.call('PTTL', KEYS[2])`;

@Injectable()
export class BalePanelService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: RedisClient,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
  ) {}

  async queue(op: BaleOperatorPrincipal, cursor?: string) {
    const marker = parseCursor(cursor, 'queue');
    const since = utc(op.notBefore);
    const rows = await this.prisma.$queryRaw<Thread[]>`
      SELECT c."id", c."contactName" AS "name",
        recent."createdAt" AS "latestAt", recent."sender", recent."clientKey"
      FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      CROSS JOIN LATERAL (
        SELECT m."createdAt", m."sender", m."clientKey" FROM "SupportChatMessage" m
        WHERE m."conversationId" = c."id" AND m."createdAt" >= ${since}::timestamp
        ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1
      ) recent
      WHERE ${verified} AND EXISTS (SELECT 1 FROM "SupportChatMessage" q WHERE q."conversationId" = c."id"
        AND q."sender" = 'CUSTOMER' AND q."createdAt" >= ${since}::timestamp)
      ${marker ? Prisma.sql`AND (recent."createdAt", c."id") < (${marker.stamp}::timestamp, ${marker.id})` : Prisma.empty}
      ORDER BY recent."createdAt" DESC, c."id" DESC LIMIT ${THREADS + 1}`;
    const threads = rows.slice(0, THREADS).map(row => ({
      id: row.id, name: row.name, latestAt: row.latestAt, lastSender: row.sender,
      operatorSlot: row.sender === 'OPERATOR' ? operatorSlot(row.clientKey, op) : null,
    }));
    const last = threads.at(-1);
    return { threads, nextCursor: last && rows.length > THREADS ? pageCursor('queue', last.latestAt, last.id) : null };
  }

  private async head(tx: Prisma.TransactionClient, id: string, since: string) {
    const [head] = await tx.$queryRaw<PanelHead[]>`
      SELECT c."contactName" AS name,
        c."contactMobile" AS mobile,
        q."id" AS "customerId", m."id" AS "latestId", m."createdAt" AS "latestAt", s."replyMessageId" AS "firstReplyId",
        (SELECT COUNT(*) FROM "SupportChatMessage" n WHERE n."conversationId" = c."id"
          AND n."createdAt" >= ${since}::timestamp) AS "messageCount"
      FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      CROSS JOIN LATERAL (
        SELECT "id" FROM "SupportChatMessage" WHERE "conversationId" = c."id"
          AND "sender" = 'CUSTOMER' AND "createdAt" >= ${since}::timestamp
        ORDER BY "createdAt" DESC, "id" DESC LIMIT 1
      ) q
      CROSS JOIN LATERAL (
        SELECT "id", "createdAt" FROM "SupportChatMessage" WHERE "conversationId" = c."id"
          AND "createdAt" >= ${since}::timestamp ORDER BY "createdAt" DESC, "id" DESC LIMIT 1
      ) m
      LEFT JOIN "SupportChatBaleOperatorStatus" s ON s."sourceMessageId" = q."id"
      WHERE c."id" = ${id} AND ${verified}`;
    if (!head) throw new NotFoundException();
    return head;
  }

  async thread(op: BaleOperatorPrincipal, id: string, before?: string) {
    requireThreadId(id);
    const marker = parseCursor(before, id);
    const since = utc(op.notBefore);
    // The returned revision must describe exactly the snapshot the operator saw.
    const { head, rows } = await this.prisma.$transaction(async tx => {
      const head = await this.head(tx, id, since);
      const rows = await tx.$queryRaw<Message[]>`
        SELECT "id", "content", "sender", "createdAt", "clientKey" FROM "SupportChatMessage"
        WHERE "conversationId" = ${id} AND "createdAt" >= ${since}::timestamp
        ${marker ? Prisma.sql`AND ("createdAt", "id") < (${marker.stamp}::timestamp, ${marker.id})` : Prisma.empty}
        ORDER BY "createdAt" DESC, "id" DESC LIMIT ${MESSAGES + 1}`;
      return { head, rows };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const messages = rows.slice(0, MESSAGES).reverse().map(row => project(row, op));
    const first = messages[0];
    return { id, name: head.name, mobile: head.mobile, messages, revision: marker ? 'history' : revision(id, head),
      peerTyping: await this.typing(op, id),
      nextBefore: first && rows.length > MESSAGES ? pageCursor(id, first.createdAt, first.id) : null };
  }

  private async typing(op: BaleOperatorPrincipal, id: string, active?: boolean) {
    const scope = createHash('sha256').update(id + ':' + utc(op.notBefore)).digest('hex');
    const key = `bale:typing:{${scope}}:`;
    const peer = key + (3 - op.slot);
    try {
      const ttl = active === undefined ? await this.redis.pttl(peer)
        : await this.redis.eval(markPresence, 2, key + op.slot, peer, active ? '1' : '0', op.sessionKey);
      if (typeof ttl === 'number') return ttl > 0;
    } catch { /* do not expose connection details */ }
    throw new ServiceUnavailableException();
  }

  async presence(op: BaleOperatorPrincipal, id: string, body: unknown) {
    requireThreadId(id);
    const typing = parsePresence(body);
    const [visible] = await this.prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT TRUE AS ok FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      JOIN "SupportChatMessage" m ON m."conversationId" = c."id"
      WHERE c."id" = ${id} AND ${verified} AND m."sender" = 'CUSTOMER'
        AND m."createdAt" >= ${utc(op.notBefore)}::timestamp LIMIT 1`;
    if (!visible) throw new NotFoundException();
    return { peerTyping: await this.typing(op, id, typing) };
  }

  async reply(op: BaleOperatorPrincipal, id: string, body: unknown) {
    requireThreadId(id);
    const { clientMessageId, content, expectedRevision } = parseReply(body);
    const key = `operator:panel:v1:${op.slot}:${op.operatorKey}:${clientMessageId}`;
    const since = utc(op.notBefore);
    const result = await this.prisma.$transaction(async tx => {
      // Compatible with the direct worker's FK KEY SHARE; serializes customer, staff and panel writers.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT c."id" FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
        WHERE c."id" = ${id} AND ${verified} FOR NO KEY UPDATE OF c FOR SHARE OF u`;
      if (!locked) throw new NotFoundException();
      const head = await this.head(tx, id, since);
      const [old] = await tx.$queryRaw<Message[]>`
        SELECT "id", "content", "sender", "createdAt", "clientKey" FROM "SupportChatMessage"
        WHERE "conversationId" = ${id} AND "clientKey" = ${key} AND "sender" = 'OPERATOR'
          AND "createdAt" >= ${since}::timestamp`;
      if (old) {
        if (old.content !== content) throw new ConflictException('Reply key already used.');
        return { row: old, created: false };
      }
      if (revision(id, head) !== expectedRevision) throw stale();
      const [limit] = await tx.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) AS count FROM "SupportChatMessage"
        WHERE "conversationId" = ${id} AND "clientKey" LIKE 'operator:panel:v1:%'
        AND "createdAt" >= (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '1 minute'`;
      if (limit.count >= 12n) throw new HttpException('Wait before sending another reply.', 429);
      const replyId = randomUUID();
      if (!head.firstReplyId) {
        // Same primary key as direct Bale Reply. If that path wins between our read and insert, refresh.
        // On the next observed revision either operator may send an intentional follow-up.
        const peer = op.pairs[2 - op.slot];
        const won = await tx.$executeRaw`
          INSERT INTO "SupportChatBaleOperatorStatus" ("sourceMessageId","replyMessageId","recipientSenderId","recipientChatId","createdAt")
          VALUES (${head.customerId}, ${replyId}, ${peer.senderId}, ${peer.chatId}, clock_timestamp() AT TIME ZONE 'UTC')
          ON CONFLICT ("sourceMessageId") DO NOTHING`;
        if (won !== 1) throw stale();
      }
      const [created] = await tx.$queryRaw<Message[]>`
        INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender","createdAt")
        VALUES (${replyId}, ${id}, ${key}, ${content}, 'OPERATOR',
          GREATEST(clock_timestamp() AT TIME ZONE 'UTC', ${utc(head.latestAt)}::timestamp + INTERVAL '1 millisecond'))
        RETURNING "id","content","sender","createdAt","clientKey"`;
      await this.audit.record({ action: 'bale.panel.reply', entityType: 'SupportChatMessage', entityId: replyId,
        metadata: { slot: op.slot, followUp: Boolean(head.firstReplyId) } }, tx);
      return { row: created, created: true };
    });
    // Presence is advisory and self-expires. A cleanup interruption must never undo a committed reply.
    if (result.created) await this.typing(op, id, false).catch(() => undefined);
    return { message: project(result.row, op) };
  }
}
