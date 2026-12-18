import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { pairedPeer } from './support-chat-bale-operator-status';
import { BaleThrottled } from './support-chat-bale-throttle';
import { commissioningMobile, ownerContactRoutingVersion, ownerWindowActive, readVerifiedOwnerContact,
  type BaleOwnerWindow } from './support-chat-bale-owner-test';
import { productionSupportNotice } from './support-chat-bale-text';
import { baleSupportContactCurrent, baleSupportContactMarker } from './support-chat-bale-contact';
import type { PrismaService } from '../../database/prisma.service';

export type BaleOperator = Readonly<{ senderId: string; chatId: string }>;

/** Actual provider communication is intentionally not registered or configured. */
interface BaleTransport {
  sendNotification(notice: Readonly<{ chatId: string; text: string }>): Promise<unknown>;
}

export type AuthenticatedBaleReply = Readonly<{
  eventId: string;
  senderId: string;
  chatId: string;
  chatType: string;
  replyToProviderMessageId: string;
  text: string;
}>;

const validId = (id: unknown): id is string => typeof id === 'string' && /^[1-9][0-9]{0,19}$/.test(id);
const enabled = () => process.env.SUPPORT_CHAT_ENABLED === 'true' && process.env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED === 'true';

/**
 * Atomically expand one website notice for the two confirmed recipients.
 * The API writes only ROOT notices and never needs provider identifiers.
 */
export async function expandOneBaleNotice(prisma: PrismaService, operators: readonly [BaleOperator, BaleOperator]) {
  const [a, b] = operators;
  if (!enabled()) return 'disabled';
  if (!validId(a?.senderId) || !validId(a?.chatId) || !validId(b?.senderId) || !validId(b?.chatId) ||
      a.senderId === b.senderId || a.chatId === b.chatId) throw new Error('Exactly two distinct private operators are required.');
  return prisma.$transaction(async tx => {
    const [root] = await tx.$queryRaw<{ id: string; sourceMessageId: string }[]>`
      SELECT "id", "sourceMessageId" FROM "SupportChatNotice"
      WHERE "kind" = 'ROOT' AND "state" = 'READY'
      ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED`;
    if (!root) return 'empty';
    for (const recipient of operators) {
      await tx.$executeRaw`
        INSERT INTO "SupportChatNotice" ("id", "sourceMessageId", "kind", "operatorSenderId", "operatorChatId")
        VALUES (${randomUUID()}, ${root.sourceMessageId}, 'RECIPIENT', ${recipient.senderId}, ${recipient.chatId})`;
    }
    await tx.$executeRaw`UPDATE "SupportChatNotice" SET "state" = 'EXPANDED' WHERE "id" = ${root.id}`;
    return 'expanded';
  });
}

export class SupportChatBaleAdapter {
  constructor(
    private readonly prisma: PrismaService,
    readonly operator: BaleOperator,
    private readonly transport: BaleTransport,
    private readonly textCutover: Date | null = null,
    private readonly coordinationOperators: readonly [BaleOperator, BaleOperator] | null = null,
    private readonly ownerWindow: BaleOwnerWindow | null = null,
  ) {
    if (!validId(operator.senderId) || !validId(operator.chatId)) throw new Error('A confirmed private operator must be configured.');
  }

  async deliverOne() {
    if (!enabled()) return 'disabled';
    const leaseId = randomUUID();
    const owner = ownerWindowActive(this.ownerWindow) ? this.ownerWindow : null;
    const ownerStart = owner?.startsAt ?? null;
    const generalCutover = this.ownerWindow ? null : this.textCutover;
    const generalProof = generalCutover ? Prisma.sql`EXISTS (
      SELECT 1 FROM "SupportConversation" c JOIN "User" u ON u."id" = c."ownerId"
      WHERE c."id" = m."conversationId" AND m."sender" = 'CUSTOMER'
        AND m."createdAt" >= (${generalCutover}::timestamptz AT TIME ZONE 'UTC')
        AND ${baleSupportContactCurrent}
        AND m."baleTextRoutingVersion" = ${baleSupportContactMarker(Prisma.sql`m."id"`, generalCutover)}
    )` : Prisma.sql`FALSE`;
    const [claimed] = await this.prisma.$transaction(async tx => {
      // A stale claim might have sent already. Never place it back in READY.
      await tx.$executeRaw`UPDATE "SupportChatNotice" SET "state" = 'UNCERTAIN', "leaseId" = NULL
        WHERE "kind" = 'RECIPIENT' AND "state" = 'IN_FLIGHT' AND "claimedAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes'`;
      return tx.$queryRaw<{
        id: string; sourceMessageId: string | null; reference: string | null; generalEligible: boolean;
        body: string | null; contactName: string | null; contactMobile: string | null; ownerRoutingVersion: string | null;
      }[]>`
        WITH claimed AS (
          UPDATE "SupportChatNotice" SET "state" = 'IN_FLIGHT', "claimedAt" = CURRENT_TIMESTAMP,
            "leaseId" = ${leaseId}
          WHERE "id" = (SELECT "id" FROM "SupportChatNotice" WHERE "kind" = 'RECIPIENT' AND "state" = 'READY'
            AND "operatorSenderId" = ${this.operator.senderId} AND "operatorChatId" = ${this.operator.chatId}
            ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED)
          RETURNING "id", "sourceMessageId"
        )
        SELECT claimed."id", m."id" AS "sourceMessageId", m."conversationId" AS reference,
          ${generalProof} AS "generalEligible", body."content" AS body,
          body."contactName", body."contactMobile", body."ownerRoutingVersion"
        FROM claimed
        LEFT JOIN "SupportChatMessage" m ON m."id" = claimed."sourceMessageId"
        LEFT JOIN LATERAL (
          SELECT m."content", c."contactName", c."contactMobile", m."baleTextRoutingVersion" AS "ownerRoutingVersion"
          FROM "SupportConversation" c WHERE c."id" = m."conversationId"
            AND m."sender" = 'CUSTOMER'
            AND m."createdAt" >= (${ownerStart}::timestamptz AT TIME ZONE 'UTC')
            AND c."ownerId" = ${owner?.userId ?? null}::text
            AND m."baleTextRoutingVersion" LIKE 'bale-owner-v1:%'
            AND m."createdAt" < (${owner?.expiresAt ?? null}::timestamptz AT TIME ZONE 'UTC')
            AND CURRENT_TIMESTAMP < ${owner?.expiresAt ?? null}::timestamptz
            AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = c."ownerId" AND u."status" = 'ACTIVE'
              AND u."isMobileVerified" AND u."mobileVerifiedAt" IS NOT NULL AND u."mobile" = c."contactMobile")
        ) body ON TRUE`;
    });
    if (!claimed) return 'empty';

    let providerMessageId: unknown;
    let throttle: BaleThrottled | undefined;
    try {
      let current = null;
      if (ownerWindowActive(owner) && claimed.body && claimed.contactMobile) {
        current = await readVerifiedOwnerContact(this.prisma, owner.userId);
      }
      const ownerTextAllowed = ownerWindowActive(owner) && current !== null &&
        commissioningMobile(claimed.contactMobile) === current.mobile &&
        claimed.ownerRoutingVersion === ownerContactRoutingVersion(owner, current);
      // General claims hold no contact/body snapshot. Re-read the same lease and
      // exact proof immediately before this recipient's dispatch. If the
      // account or registration changed, only the usual reference is sent.
      const general = generalCutover && claimed.generalEligible && claimed.sourceMessageId
        ? await this.confirmGeneralNotice(claimed.id, leaseId, claimed.sourceMessageId, generalCutover) : null;
      providerMessageId = await this.transport.sendNotification({
        chatId: this.operator.chatId,
        text: productionSupportNotice(claimed.reference ?? null, ownerTextAllowed ? claimed.body : general?.content ?? null,
          { name: ownerTextAllowed ? claimed.contactName : general?.name ?? null,
            mobile: ownerTextAllowed ? claimed.contactMobile : general?.mobile ?? null }),
      });
    } catch (error) {
      // Provider might have accepted it; the outcome is uncertain.
      if (error instanceof BaleThrottled) throttle = error;
    }

    if (!validId(providerMessageId)) {
      try {
        await this.prisma.$executeRaw`UPDATE "SupportChatNotice" SET "state" = 'UNCERTAIN', "leaseId" = NULL
          WHERE "id" = ${claimed.id} AND "state" = 'IN_FLIGHT' AND "leaseId" = ${leaseId}`;
      } catch (error) {
        // Even a failed write preserves the stale-claim no-resend rule.
        if (!throttle) throw error;
      }
      if (throttle) throw throttle;
      return 'uncertain';
    }

    // Recording the exact provider ID and marking delivery is a single write.
    // If the write faults, the row can only age into UNCERTAIN, never resend.
    const updated = await this.prisma.$executeRaw`
      UPDATE "SupportChatNotice" SET "state" = 'DELIVERED', "providerMessageId" = ${providerMessageId}, "leaseId" = NULL
      WHERE "id" = ${claimed.id} AND "state" = 'IN_FLIGHT' AND "leaseId" = ${leaseId}`;
    return updated === 1 ? 'delivered' : 'uncertain';
  }

  private async confirmGeneralNotice(id: string, leaseId: string, messageId: string, cutover: Date) {
    const [notice] = await this.prisma.$queryRaw<{ content: string; name: string; mobile: string }[]>`
      SELECT m."content", c."contactName" AS name, c."contactMobile" AS mobile
      FROM "SupportChatNotice" n
      JOIN "SupportChatMessage" m ON m."id" = n."sourceMessageId"
      JOIN "SupportConversation" c ON c."id" = m."conversationId"
      JOIN "User" u ON u."id" = c."ownerId"
      WHERE n."id" = ${id} AND n."state" = 'IN_FLIGHT' AND n."leaseId" = ${leaseId}
        AND n."kind" = 'RECIPIENT' AND n."operatorSenderId" = ${this.operator.senderId}
        AND n."operatorChatId" = ${this.operator.chatId}
        AND m."id" = ${messageId} AND m."sender" = 'CUSTOMER'
        AND m."createdAt" >= (${cutover}::timestamptz AT TIME ZONE 'UTC')
        AND ${baleSupportContactCurrent}
        AND m."baleTextRoutingVersion" = ${baleSupportContactMarker(Prisma.sql`m."id"`, cutover)}`;
    return notice ?? null;
  }

  /** Internal only: a future verified provider adapter must authenticate this update first. */
  async acceptAuthenticatedReply(input: AuthenticatedBaleReply) {
    if (!enabled()) return 'disabled';
    if (input.chatType !== 'private' || input.chatId !== this.operator.chatId || input.senderId !== this.operator.senderId ||
      !(input.eventId === '0' || validId(input.eventId)) || !validId(input.replyToProviderMessageId) || typeof input.text !== 'string' ||
      !input.text.trim() || input.text.length > 2000 || input.text.includes('\0')) return 'ignored';
    const content = input.text.trim();
    const peer = this.coordinationOperators ? pairedPeer(this.coordinationOperators, this.operator) : null;
    if (this.coordinationOperators && !peer) return 'ignored';

    return this.prisma.$transaction(async tx => {
      const [mapping] = await tx.$queryRaw<{ conversationId: string; sourceMessageId: string }[]>`
        SELECT m."conversationId", m."id" AS "sourceMessageId" FROM "SupportChatNotice" AS n
        JOIN "SupportChatMessage" AS m ON m."id" = n."sourceMessageId"
        WHERE n."state" = 'DELIVERED' AND n."kind" = 'RECIPIENT' AND m."sender" = 'CUSTOMER' AND n."operatorSenderId" = ${this.operator.senderId}
          AND n."operatorChatId" = ${this.operator.chatId} AND n."providerMessageId" = ${input.replyToProviderMessageId}`;
      if (!mapping) return 'unmapped';
      const consumed = await tx.$executeRaw`
        INSERT INTO "SupportChatProviderEvent" ("id", "senderId", "chatId", "eventId")
        VALUES (${randomUUID()}, ${input.senderId}, ${input.chatId}, ${input.eventId})
        ON CONFLICT ("senderId", "chatId", "eventId") DO NOTHING`;
      if (consumed !== 1) return 'duplicate';
      const replyMessageId = randomUUID();
      if (peer) {
        const won = await tx.$executeRaw`
          INSERT INTO "SupportChatBaleOperatorStatus" ("sourceMessageId", "replyMessageId", "recipientSenderId", "recipientChatId", "createdAt")
          VALUES (${mapping.sourceMessageId}, ${replyMessageId}, ${peer.senderId}, ${peer.chatId}, CURRENT_TIMESTAMP AT TIME ZONE 'UTC') ON CONFLICT ("sourceMessageId") DO NOTHING`;
        if (won !== 1) return 'duplicate';
      }
      const key = 'bale:' + input.senderId + ':' + input.chatId + ':' + input.eventId;
      await tx.$executeRaw`
        INSERT INTO "SupportChatMessage" ("id", "conversationId", "clientKey", "content", "sender")
        VALUES (${replyMessageId}, ${mapping.conversationId}, ${key}, ${content}, 'OPERATOR')`;
      return 'posted';
    });
  }
}

export function acceptBaleOperatorReply(adapters: readonly SupportChatBaleAdapter[], input: AuthenticatedBaleReply) {
  const matches = adapters.filter(adapter => adapter.operator.chatId === input.chatId && adapter.operator.senderId === input.senderId);
  return matches.length === 1 ? matches[0].acceptAuthenticatedReply(input) : Promise.resolve('ignored' as const);
}
