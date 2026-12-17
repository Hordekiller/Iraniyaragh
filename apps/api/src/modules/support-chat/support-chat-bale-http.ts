import { BaleThrottled, parseBaleRetryAfter } from './support-chat-bale-throttle';
import { operatorStatusReference } from './support-chat-bale-operator-status';
import { validBaleNotice } from './support-chat-bale-text';
import { baleOwnerOrder, baleOwnerTestRequested, baleOwnerWindow, ownerWindowActive } from './support-chat-bale-owner-test';
import type { PrismaService } from '../../database/prisma.service';
import type { AuthenticatedBaleReply } from './support-chat-bale.adapter';

type Http = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'json'> & Partial<Pick<Response, 'status' | 'headers' | 'body'>>>;
type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const safeInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positiveId = (value: unknown) => safeInt(value) && value > 0;
const canPoll = () => process.env.SUPPORT_CHAT_ENABLED === 'true' &&
  process.env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED === 'true' &&
  process.env.SUPPORT_CHAT_BALE_POLLING_ENABLED === 'true';

/** Injection only: application wiring deliberately supplies no actual fetch. */
export function createBaleHttp(token: string, http: Http, {
  pairingOnly = false, productionThrottle = false, supportTextRecipients = [], supportStatusRecipients = [], paidOrderChats,
}: {
  pairingOnly?: boolean;
  productionThrottle?: boolean;
  supportTextRecipients?: readonly string[];
  supportStatusRecipients?: readonly string[];
  paidOrderChats?: readonly [string, string];
} = {}) {
  if (!/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(token) || token.length > 200) {
    throw new Error('Invalid support bot credential format.');
  }
  async function call(method: 'sendMessage' | 'getUpdates' | 'getMe' | 'getWebhookInfo', body: Record<string, unknown>, timeout: number) {
    const pairAuthorized = process.env.NODE_ENV === 'staging' && process.env.SUPPORT_CHAT_STAGING_RUNNER === 'true' &&
      process.env.SUPPORT_CHAT_STAGING_PAIR_NETWORK === 'true';
    if (pairingOnly ? (!pairAuthorized || method === 'sendMessage') : !canPoll()) {
      throw new Error('Bale transport is disabled.');
    }
    try {
      const response = await http('https://tapi.bale.ai/bot' + token + '/' + method, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (productionThrottle && response.status === 429) {
        void response.body?.cancel().catch(() => undefined);
        throw new BaleThrottled(parseBaleRetryAfter(response.headers?.get('Retry-After')));
      }
      const json = response.ok ? object(await response.json()) : null;
      if (json?.ok !== true) throw new Error();
      return json.result;
    } catch (error) {
      if (productionThrottle && error instanceof BaleThrottled) throw error;
      // The token is in the HTTPS URL. Never return the original exception,
      // URL, HTTP response text, or underlying error cause to logs or callers.
      throw new Error('Bale API request did not complete successfully.');
    }
  }

  async function discoverDedicatedBot(expectedUsername: string) {
    const me = object(await call('getMe', {}, 5000));
    const webhook = object(await call('getWebhookInfo', {}, 5000));
    if (!positiveId(me?.id) || me?.is_bot !== true || typeof me?.username !== 'string' ||
      me.username.toLowerCase() !== expectedUsername.toLowerCase() || webhook?.url !== '') {
      throw new Error('Configured staging bot identity or channel mode does not match.');
    }
    return String(me.id);
  }

  async function postPrivate(chatId: string, text: string) {
    const result = object(await call('sendMessage', { chat_id: chatId, text }, 5000));
    const postedChat = object(result?.chat);
    if (!positiveId(result?.message_id) || !positiveId(postedChat?.id) || String(postedChat?.id) !== chatId || postedChat?.type !== 'private') {
      throw new Error('Unexpected Bale delivery result.');
    }
    return String(result?.message_id);
  }

  return {
    discoverDedicatedBot,
    async checkDedicatedBot(expectedBotId: string, expectedUsername: string) {
      if (await discoverDedicatedBot(expectedUsername) !== expectedBotId) {
        throw new Error('Configured staging bot identity or channel mode does not match.');
      }
    },
    async sendNotification({ chatId, text }: { chatId: string; text: string }) {
      const allows = (ids: readonly string[]) => productionThrottle && ids.length === 2 &&
        ids[0] !== ids[1] && ids.includes(chatId);
      const maySendBody = !baleOwnerTestRequested() || ownerWindowActive(baleOwnerWindow());
      if (!/^[1-9][0-9]{0,19}$/.test(chatId) ||
          !(validBaleNotice(text, maySendBody && allows(supportTextRecipients)) ||
            (allows(supportStatusRecipients) && operatorStatusReference(text)))) {
        throw new Error('Invalid outbound support notification.');
      }
      return postPrivate(chatId, text);
    },
    async sendPaidOrderNotification({ chatId, text }: { chatId: string; text: string }) {
      const enabled = baleOwnerTestRequested() ? ownerWindowActive(baleOwnerOrder()?.window ?? null) :
        process.env.SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED === 'true' &&
        process.env.SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED === 'true';
      if (pairingOnly || !productionThrottle || process.env.NODE_ENV !== 'production' || !enabled ||
          !paidOrderChats || paidOrderChats[0] === paidOrderChats[1] ||
          !paidOrderChats.every(id => /^[1-9][0-9]{0,15}$/.test(id)) ||
          !paidOrderChats.includes(chatId) || !text.startsWith('#سفارش_پرداخت_شده ') || text.length > 3900) {
        throw new Error('Invalid private paid-order notification.');
      }
      return postPrivate(chatId, text);
    },
    async poll(offset: number, maxWaitMs?: number) {
      if ((pairingOnly && offset !== 0) || !safeInt(offset)) throw new Error('Invalid Bale update cursor.');
      const waitMs = maxWaitMs === undefined ? 15000 : Math.max(1, Math.min(15000, Math.floor(maxWaitMs)));
      const timeout = Math.min(12, Math.max(0, Math.floor((waitMs - 1000) / 1000)));
      const result = await call('getUpdates', { offset, timeout, limit: pairingOnly ? 100 : 25 }, waitMs);
      if (!Array.isArray(result) || result.length > (pairingOnly ? 100 : 25)) throw new Error('Unexpected Bale updates.');
      return result;
    },
  };
}

export function parseBaleUpdate(input: unknown, expectedBotId: string) {
  const update = object(input);
  const eventId = update?.update_id;
  if (!safeInt(eventId) || eventId >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid Bale event ID.');
  const msg = object(update?.message);
  const chat = object(msg?.chat);
  const sender = object(msg?.from);
  const original = object(msg?.reply_to_message);
  const originalSender = object(original?.from);
  const originalChat = object(original?.chat);
  if (!msg || msg.sender_chat || msg.forward_from || msg.forward_from_chat || msg.forward_date ||
    typeof msg.text !== 'string' || sender?.is_bot !== false || chat?.type !== 'private' ||
    !positiveId(chat.id) || !positiveId(sender.id) || !positiveId(original?.message_id) ||
    !positiveId(originalSender?.id) || originalSender?.is_bot !== true || String(originalSender.id) !== expectedBotId ||
    originalChat?.type !== 'private' || originalChat?.id !== chat.id || operatorStatusReference(original?.text)) return { eventId, reply: null };
  return { eventId, reply: {
    eventId: String(eventId), senderId: String(sender.id), chatId: String(chat.id),
    chatType: 'private', replyToProviderMessageId: String(original?.message_id), text: msg.text,
  } satisfies AuthenticatedBaleReply };
}

type ReplyOutcome = 'disabled' | 'ignored' | 'unmapped' | 'duplicate' | 'posted';

/** One poll cycle only. No timer, automatic startup or webhook is registered. */
export async function pollBaleOnce(options: {
  prisma: PrismaService;
  expectedBotId: string;
  poll: (offset: number) => Promise<unknown[]>;
  accept: (reply: AuthenticatedBaleReply) => Promise<ReplyOutcome>;
}) {
  if (!canPoll()) return 'disabled';
  const { prisma, expectedBotId, poll, accept } = options;
  if (!/^[1-9][0-9]{0,19}$/.test(expectedBotId)) throw new Error('Invalid confirmed Bale bot identity.');

  return prisma.$transaction(async tx => {
    // All workers on this site share an advisory transaction lease. Do not reuse
    // this dedicated support bot with other applications or a webhook.
    const [lease] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(786645130) AS acquired`;
    if (!lease?.acquired) return 'busy';
    const [cursor] = await tx.$queryRaw<{ nextOffset: bigint }[]>`
      SELECT "nextOffset" FROM "SupportChatBaleCursor" WHERE "botId" = ${expectedBotId}`;
    let next = cursor ? Number(cursor.nextOffset) : 0;
    if (!safeInt(next)) throw new Error('Stored Bale update cursor is invalid.');
    const updates = (await poll(next)).map(update => parseBaleUpdate(update, expectedBotId)).sort((a, b) => a.eventId - b.eventId);
    for (const { eventId, reply } of updates) {
      if (eventId < next) continue;
      const outcome = reply ? await accept(reply) : 'ignored';
      if (outcome === 'disabled') return 'disabled';
      if (outcome === 'unmapped' && reply) {
        // Retry the exact event briefly. Retain only metadata, never its body.
        // On third attempt or two minutes, quarantine and advance to later replies.
        const [audit] = await tx.$queryRaw<{ quarantinedAt: Date | null }[]>`
          INSERT INTO "SupportChatBaleDeferred" ("botId", "eventId", "noticeId")
          VALUES (${expectedBotId}, ${reply.eventId}, ${reply.replyToProviderMessageId})
          ON CONFLICT ("botId", "eventId") DO UPDATE SET
            "attempts" = least(3, "SupportChatBaleDeferred"."attempts" + 1),
            "lastSeenAt" = CURRENT_TIMESTAMP,
            "quarantinedAt" = coalesce("SupportChatBaleDeferred"."quarantinedAt",
              CASE WHEN "SupportChatBaleDeferred"."attempts" >= 2 OR
                "SupportChatBaleDeferred"."firstSeenAt" <= CURRENT_TIMESTAMP - INTERVAL '2 minutes'
                THEN CURRENT_TIMESTAMP ELSE NULL END)
          RETURNING "quarantinedAt"`;
        if (!audit?.quarantinedAt) return 'waiting-for-map';
      } else if (reply && (outcome === 'posted' || outcome === 'duplicate')) {
        await tx.$executeRaw`UPDATE "SupportChatBaleDeferred" SET "resolvedAt" = CURRENT_TIMESTAMP
          WHERE "botId" = ${expectedBotId} AND "eventId" = ${reply.eventId}
            AND "quarantinedAt" IS NULL AND "resolvedAt" IS NULL`;
      }
      next = eventId + 1;
      await tx.$executeRaw`
        INSERT INTO "SupportChatBaleCursor" ("botId", "nextOffset") VALUES (${expectedBotId}, ${BigInt(next)})
        ON CONFLICT ("botId") DO UPDATE SET "nextOffset" = EXCLUDED."nextOffset", "updatedAt" = CURRENT_TIMESTAMP`;
    }
    return updates.length ? 'processed' : 'empty';
  }, { timeout: 25000 });
}
