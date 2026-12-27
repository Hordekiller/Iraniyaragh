import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit-log.service';
import { PrismaService } from '../../database/prisma.service';
import { REDIS_CLIENT, type RedisClient } from '../redis/redis.client';
import type { BaleOperatorPrincipal } from './bale-operator.guard';
import { balePanelContactGeneration } from './bale-panel-contact';
import { historyCursor, operatorSlot, pageCursor, type PanelHead, parseCursor, parseHistoryCursor,
  parsePresence, parseReply, publicGeneration, requireThreadId, revision } from './bale-panel.contract';
import { baleSupportContactCurrent } from './support-chat-bale-contact';
import { imageData, requireImageReference, requireSupportImages, supportImagesEnabled } from './support-chat-images';

type Message = {
  id: string;
  sender: 'CUSTOMER' | 'OPERATOR';
  clientKey: string;
  content: string;
  createdAt: Date;
  hasImage?: boolean;
};
type Thread = Pick<Message, 'id' | 'clientKey' | 'sender'> & { latestAt: Date; name: string | null };
const THREADS = 25;
const MESSAGES = 50;
const stale = () => new ConflictException('Refresh this conversation before sending another reply.');

// TIMESTAMP(3) columns store UTC without an offset. Do not let the database session's timezone shift the cutover.
const utc = (date: Date) => date.toISOString().slice(0, 23);
// Only messages captured in this contact generation, or direct Bale replies
// whose recorded winner belongs to one of this generation's customer messages.
const markerSql = Prisma.sql`episode.marker`;
function visibleMessage(marker: Prisma.Sql, since: string) {
  return Prisma.sql`m."createdAt" >= ${since}::timestamp AND (
    (m."balePanelContactGeneration" = ${marker} AND
      (m."sender" = 'CUSTOMER' OR (m."sender" = 'OPERATOR' AND m."clientKey" LIKE 'operator:panel:v1:%')))
    OR (m."balePanelContactGeneration" IS NULL AND m."sender" = 'OPERATOR' AND m."clientKey" LIKE 'bale:%' AND EXISTS (
      SELECT 1 FROM "SupportChatBaleOperatorStatus" s JOIN "SupportChatMessage" source
        ON source."id" = s."sourceMessageId"
      WHERE s."replyMessageId" = m."id" AND source."conversationId" = m."conversationId"
        AND source."sender" = 'CUSTOMER' AND source."createdAt" >= ${since}::timestamp
        AND source."balePanelContactGeneration" = ${marker}
    ))
  )`;
}

function episode(op: BaleOperatorPrincipal) {
  return Prisma.sql`CROSS JOIN LATERAL (SELECT ${balePanelContactGeneration(op)} AS marker) episode`;
}

function firstCustomer(since: string) {
  return Prisma.sql`CROSS JOIN LATERAL (
    SELECT "id" FROM "SupportChatMessage"
    WHERE "conversationId" = c."id" AND "balePanelContactGeneration" = episode.marker
      AND "sender" = 'CUSTOMER' AND "createdAt" >= ${since}::timestamp
    ORDER BY "createdAt" ASC, "id" ASC LIMIT 1
  ) first_customer`;
}

function project(row: Message, op: BaleOperatorPrincipal) {
  return { id: row.id, createdAt: row.createdAt, text: row.content, sender: row.sender,
    operatorSlot: row.sender === 'OPERATOR' ? operatorSlot(row.clientKey, op) : null,
    ...(row.hasImage ? { hasImage: true } : {}) };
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
      ${episode(op)} ${firstCustomer(since)}
      CROSS JOIN LATERAL (
        SELECT m."createdAt", m."sender", m."clientKey" FROM "SupportChatMessage" m
        WHERE m."conversationId" = c."id" AND ${visibleMessage(markerSql, since)}
        ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1
      ) recent
      WHERE ${baleSupportContactCurrent}
      ${marker ? Prisma.sql`AND (recent."createdAt", c."id") < (${marker.stamp}::timestamp, ${marker.id})` : Prisma.empty}
      ORDER BY recent."createdAt" DESC, c."id" DESC LIMIT ${THREADS + 1}`;
    const threads = rows.slice(0, THREADS).map(row => ({
      id: row.id, name: row.name, latestAt: row.latestAt, lastSender: row.sender,
      operatorSlot: row.sender === 'OPERATOR' ? operatorSlot(row.clientKey, op) : null,
    }));
    const last = threads.at(-1);
    return { threads, nextCursor: last && rows.length > THREADS ? pageCursor('queue', last.latestAt, last.id) : null };
  }

  private async head(tx: Prisma.TransactionClient, op: BaleOperatorPrincipal, id: string, since: string) {
    const [head] = await tx.$queryRaw<Omit<PanelHead, 'generation'>[]>`
      SELECT c."contactName" AS name, c."contactMobile" AS mobile,
        episode.marker AS "contactMarker",
        q."id" AS "customerId", latest."id" AS "latestId", latest."createdAt" AS "latestAt",
        s."replyMessageId" AS "firstReplyId",
        (SELECT COUNT(*) FROM "SupportChatMessage" m WHERE m."conversationId" = c."id"
          AND ${visibleMessage(markerSql, since)}) AS "messageCount"
      FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      ${episode(op)} ${firstCustomer(since)}
      CROSS JOIN LATERAL (
        SELECT "id" FROM "SupportChatMessage" WHERE "conversationId" = c."id"
          AND "balePanelContactGeneration" = episode.marker
          AND "sender" = 'CUSTOMER' AND "createdAt" >= ${since}::timestamp
        ORDER BY "createdAt" DESC, "id" DESC LIMIT 1
      ) q
      CROSS JOIN LATERAL (
        SELECT m."id", m."createdAt" FROM "SupportChatMessage" m WHERE m."conversationId" = c."id"
          AND ${visibleMessage(markerSql, since)} ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1
      ) latest
      LEFT JOIN "SupportChatBaleOperatorStatus" s ON s."sourceMessageId" = q."id"
      WHERE c."id" = ${id} AND ${baleSupportContactCurrent}`;
    if (!head) throw new NotFoundException();
    return { ...head, generation: publicGeneration(op, id, head.contactMarker) };
  }

  async thread(op: BaleOperatorPrincipal, id: string, before?: string) {
    requireThreadId(id);
    const marker = parseHistoryCursor(before, id);
    const since = utc(op.notBefore);
    // The returned revision must describe exactly the snapshot the operator saw.
    const { head, rows } = await this.prisma.$transaction(async tx => {
      const head = await this.head(tx, op, id, since);
      if (marker && marker.generation !== head.generation) throw new NotFoundException();
      const rows = await tx.$queryRaw<Message[]>`
        SELECT m."id", m."content", m."sender", m."createdAt", m."clientKey"
        ${supportImagesEnabled() ? Prisma.sql`, EXISTS (SELECT 1 FROM "SupportChatImage" i WHERE i."messageId" = m."id") AS "hasImage"` : Prisma.empty}
        FROM "SupportChatMessage" m
        WHERE m."conversationId" = ${id} AND ${visibleMessage(Prisma.sql`${head.contactMarker}`, since)}
        ${marker ? Prisma.sql`AND (m."createdAt", m."id") < (${marker.stamp}::timestamp, ${marker.id})` : Prisma.empty}
        ORDER BY m."createdAt" DESC, m."id" DESC LIMIT ${MESSAGES + 1}`;
      return { head, rows };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const messages = rows.slice(0, MESSAGES).reverse().map(row => project(row, op));
    const first = messages[0];
    return { id, generation: head.generation, name: head.name, mobile: head.mobile, messages,
      ...(supportImagesEnabled() ? { imagesAvailable: true } : {}),
      revision: marker ? 'history' : revision(id, head),
      peerTyping: await this.typing(op, id, head.generation),
      nextBefore: first && rows.length > MESSAGES ? historyCursor(id, head.generation, first.createdAt, first.id) : null };
  }

  async image(op: BaleOperatorPrincipal, id: string, imageId: string) {
    requireSupportImages();
    requireThreadId(id);
    requireImageReference(imageId);
    const since = utc(op.notBefore);
    const [row] = await this.prisma.$queryRaw<{ bytes: Uint8Array }[]>`
      SELECT i."bytes" FROM "SupportChatImage" i JOIN "SupportChatMessage" m ON m."id" = i."messageId"
      JOIN "SupportConversation" c ON c."id" = m."conversationId" JOIN "User" u ON u."id" = c."ownerId"
      ${episode(op)}
      WHERE c."id" = ${id} AND i."messageId" = ${imageId} AND m."sender" = 'CUSTOMER'
      AND ${baleSupportContactCurrent} AND ${visibleMessage(markerSql, since)}`;
    const data = imageData(row);
    await this.audit.record({ action: 'bale.panel.image-read', entityType: 'SupportChatMessage',
      entityId: imageId, metadata: { slot: op.slot } });
    return data;
  }

  private async typing(op: BaleOperatorPrincipal, id: string, generation: string, active?: boolean) {
    const scope = createHash('sha256').update(JSON.stringify([id, generation, op.panelRevision])).digest('hex');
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
    const { typing, expectedGeneration } = parsePresence(body);
    const [visible] = await this.prisma.$queryRaw<{ contactMarker: string }[]>`
      SELECT episode.marker AS "contactMarker" FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      ${episode(op)} ${firstCustomer(utc(op.notBefore))}
      WHERE c."id" = ${id} AND ${baleSupportContactCurrent}`;
    if (!visible || publicGeneration(op, id, visible.contactMarker) !== expectedGeneration) throw new NotFoundException();
    return { peerTyping: await this.typing(op, id, expectedGeneration, typing) };
  }

  async reply(op: BaleOperatorPrincipal, id: string, body: unknown) {
    requireThreadId(id);
    const { clientMessageId, content, expectedRevision, expectedGeneration } = parseReply(body);
    const key = `operator:panel:v1:${op.slot}:${op.operatorKey}:${expectedGeneration}:${clientMessageId}`;
    const since = utc(op.notBefore);
    const result = await this.prisma.$transaction(async tx => {
      // Compatible with the direct worker's FK KEY SHARE; serializes customer, staff and panel writers.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT c."id" FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
        WHERE c."id" = ${id} AND ${baleSupportContactCurrent} FOR NO KEY UPDATE OF c FOR SHARE OF u`;
      if (!locked) throw new NotFoundException();
      const head = await this.head(tx, op, id, since);
      if (head.generation !== expectedGeneration) throw new NotFoundException();
      const [old] = await tx.$queryRaw<Message[]>`
        SELECT "id", "content", "sender", "createdAt", "clientKey" FROM "SupportChatMessage"
        WHERE "conversationId" = ${id} AND "clientKey" = ${key} AND "sender" = 'OPERATOR'
          AND "createdAt" >= ${since}::timestamp AND "balePanelContactGeneration" = ${head.contactMarker}`;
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
        INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender","balePanelContactGeneration","createdAt")
        VALUES (${replyId}, ${id}, ${key}, ${content}, 'OPERATOR', ${head.contactMarker},
          GREATEST(clock_timestamp() AT TIME ZONE 'UTC', ${utc(head.latestAt)}::timestamp + INTERVAL '1 millisecond'))
        RETURNING "id","content","sender","createdAt","clientKey"`;
      await this.audit.record({ action: 'bale.panel.reply', entityType: 'SupportChatMessage', entityId: replyId,
        metadata: { slot: op.slot, followUp: Boolean(head.firstReplyId) } }, tx);
      return { row: created, created: true };
    });
    // Presence is advisory and self-expires. A cleanup interruption must never undo a committed reply.
    if (result.created) await this.typing(op, id, expectedGeneration, false).catch(() => undefined);
    return { message: project(result.row, op) };
  }
}
