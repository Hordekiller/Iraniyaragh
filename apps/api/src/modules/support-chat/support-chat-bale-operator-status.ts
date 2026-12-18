import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../database/prisma.service';
import type { BaleOperator } from './support-chat-bale.adapter';
import { isSupportReference, safeBaleBody } from './support-chat-bale-text';
import { BaleThrottled } from './support-chat-bale-throttle';

type Operators = readonly [BaleOperator, BaleOperator];
const statusPrefix = '#پشتیبانی\nهمکار شما به این پیام مشتری پاسخ داد. این اعلان پاسخی به مشتری نمی‌فرستد.\nشناسهٔ گفتگو: ';
const replyLabel = '\n\nپاسخ اپراتور دیگر:\n';
const operatorId = (id: string) => /^[1-9][0-9]{0,15}$/.test(id);

export function operatorStatusReference(text: unknown): boolean {
  if (typeof text !== 'string' || text.length > 3900 || !text.startsWith(statusPrefix)) return false;
  const [reference, copiedReply, extra] = text.slice(statusPrefix.length).split(replyLabel);
  return isSupportReference(reference) && extra === undefined &&
    (copiedReply === undefined || safeBaleBody(copiedReply) === copiedReply);
}

export function pairedPeer(operators: Operators, author: BaleOperator): BaleOperator | null {
  const [a, b] = operators;
  if (![a.senderId, a.chatId, b.senderId, b.chatId].every(operatorId) ||
      a.senderId === b.senderId || a.chatId === b.chatId) return null;
  if (a.senderId === author.senderId && a.chatId === author.chatId) return b;
  if (b.senderId === author.senderId && b.chatId === author.chatId) return a;
  return null;
}

export async function deliverOneOperatorStatus(prisma: PrismaService, operators: Operators,
  sendNotification: (input: { chatId: string; text: string }) => Promise<unknown>) {
  const [a, b] = operators;
  if (!pairedPeer(operators, a)) throw new Error('Exactly two confirmed private operator bindings are required.');
  const leaseId = randomUUID();
  const [claim] = await prisma.$transaction(async tx => {
    await tx.$executeRaw`UPDATE "SupportChatBaleOperatorStatus" SET "state" = 'UNCERTAIN', "leaseId" = NULL
      WHERE "state" = 'IN_FLIGHT' AND "claimedAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '5 minutes'`;
    await tx.$executeRaw`UPDATE "SupportChatBaleOperatorStatus" SET "state" = 'EXPIRED'
      WHERE "state" = 'READY' AND "createdAt" < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '1 hour'`;
    return tx.$queryRaw<{ sourceMessageId: string; recipientChatId: string; reference: string; reply: string | null }[]>`
      UPDATE "SupportChatBaleOperatorStatus" AS s SET "state" = 'IN_FLIGHT',
        "claimedAt" = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'), "leaseId" = ${leaseId}
      WHERE s."sourceMessageId" = (
        SELECT "sourceMessageId" FROM "SupportChatBaleOperatorStatus" WHERE "state" = 'READY'
          AND (("recipientChatId" = ${a.chatId} AND "recipientSenderId" = ${a.senderId}) OR
            ("recipientChatId" = ${b.chatId} AND "recipientSenderId" = ${b.senderId}))
        ORDER BY "createdAt", "sourceMessageId" LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING "sourceMessageId", "recipientChatId",
        (SELECT "conversationId" FROM "SupportChatMessage" WHERE "id" = s."sourceMessageId") AS reference,
        -- Panel replies are visible inside the authenticated app; never copy their body to Bale.
        (SELECT CASE WHEN r."clientKey" LIKE 'bale:%' THEN r."content"
                     WHEN r."clientKey" LIKE 'operator:panel:v1:%' THEN '' END
          FROM "SupportChatMessage" AS r JOIN "SupportChatMessage" AS m ON m."id" = s."sourceMessageId"
          WHERE r."id" = s."replyMessageId" AND r."conversationId" = m."conversationId"
            AND r."sender" = 'OPERATOR') AS reply`;
  });
  if (!claim) return 'empty';
  let delivered = false;
  let throttle: BaleThrottled | undefined;
  try {
    if (isSupportReference(claim.reference) && claim.reply !== null) {
      const copy = safeBaleBody(claim.reply);
      const text = statusPrefix + claim.reference + (copy ? replyLabel + copy : '');
      const result = await sendNotification({ chatId: claim.recipientChatId, text });
      delivered = typeof result === 'string' && operatorId(result);
    }
  } catch (error) {
    if (error instanceof BaleThrottled) throttle = error;
  }
  try {
    const changed = await prisma.$executeRaw`
      UPDATE "SupportChatBaleOperatorStatus" SET "state" = ${delivered ? 'DELIVERED' : 'UNCERTAIN'}, "leaseId" = NULL
      WHERE "sourceMessageId" = ${claim.sourceMessageId} AND "state" = 'IN_FLIGHT' AND "leaseId" = ${leaseId}`;
    if (throttle) throw throttle;
    return delivered && changed === 1 ? 'delivered' : 'uncertain';
  } catch (error) {
    // IN_FLIGHT ages into UNCERTAIN if the terminal write was interrupted.
    throw throttle ?? error;
  }
}
