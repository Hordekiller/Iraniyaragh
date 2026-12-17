import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../database/prisma.service';
import { acceptBaleOperatorReply, expandOneBaleNotice, SupportChatBaleAdapter, type BaleOperator } from './support-chat-bale.adapter';
import { paidOrderBaleCutover, processOnePaidOrderBale } from './support-chat-bale-paid-order';
import { deliverOneOperatorStatus } from './support-chat-bale-operator-status';
import { baleTextCutover } from './support-chat-bale-text';
import { baleOwnerOrder, baleOwnerTestRequested, baleOwnerWindow } from './support-chat-bale-owner-test';
import { BaleThrottled } from './support-chat-bale-throttle';
import { createBaleHttp, pollBaleOnce } from './support-chat-bale-http';

const username = 'Iraniyaragh_bot';
const validId = (v: unknown): v is string => typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v);
function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

export function productionSecretPath(env: NodeJS.ProcessEnv) {
  const path = env.SUPPORT_CHAT_PROD_SECRET_FILE;
  if (env.NODE_ENV !== 'production' || env.SUPPORT_CHAT_PROD_WORKER !== 'true' ||
      env.SUPPORT_CHAT_PROD_EXCLUSIVE_BOT !== 'true' ||
      ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_BALE_POLLING_ENABLED'].some(k => env[k] !== 'true') ||
      ['SUPPORT_CHAT_STAGING_RUNNER', 'SUPPORT_CHAT_STAGING_NETWORK', 'SUPPORT_CHAT_STAGING_PAIR_NETWORK',
        'SUPPORT_CHAT_BALE_TEXT_ENABLED'].some(k => env[k] === 'true') || !path || !isAbsolute(path)) {
    throw new Error('Production Bale worker is not commissioned.');
  }
  return path;
}

export function parseProductionSecret(input: unknown) {
  const data = record(input);
  if (!data || Object.keys(data).length !== 4 || data.botUsername !== username || !validId(data.botId) ||
      typeof data.token !== 'string' || data.token.length > 200 ||
      !/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(data.token) ||
      !Array.isArray(data.operators) || data.operators.length !== 2) throw new Error('Invalid production Bale configuration.');
  const parseOperator = (v: unknown): BaleOperator => {
    const row = record(v);
    if (!row || Object.keys(row).length !== 2 || !validId(row.senderId) || !validId(row.chatId)) throw new Error('Invalid private operator.');
    return { senderId: row.senderId, chatId: row.chatId };
  };
  const first = parseOperator(data.operators[0]);
  const second = parseOperator(data.operators[1]);
  if (first.senderId === second.senderId || first.chatId === second.chatId) throw new Error('Two distinct private operators required.');
  return { token: data.token, botId: data.botId, botUsername: username, operators: [first, second] as const };
}

async function loadProductionSecret(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = await fd.stat();
    if (!s.isFile() || s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o600 || s.size < 1 || s.size > 4096) {
      throw new Error('A private owner-only production secret file is required.');
    }
    const buf = Buffer.alloc(4097);
    let used = 0;
    while (used < buf.length) {
      const { bytesRead } = await fd.read(buf, used, buf.length - used, null);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (!used || used === buf.length) throw new Error('Invalid production secret length.');
    return parseProductionSecret(JSON.parse(buf.subarray(0, used).toString('utf8')));
  } finally { await fd.close(); }
}

type Pause = (delay: number, signal: AbortSignal) => Promise<void>;
const abortablePause: Pause = (delay, signal) => sleep(delay, undefined, { signal });

async function observeThrottle(throttle: BaleThrottled, signal: AbortSignal, pause: Pause) {
  if (throttle.retryAfterMs === null) {
    console.warn('Bale limited the worker without a valid cooldown; leaving it stopped.');
    return false;
  }
  // Existing minimum cycle spacing applies to a zero/past hint. Use bounded
  // timer chunks so a very large valid provider delay cannot overflow Node.
  let remaining = Math.max(1000, throttle.retryAfterMs);
  while (remaining > 0 && !signal.aborted) {
    const slice = Math.min(60_000, remaining);
    try { await pause(slice, signal); }
    catch { return false; } // Do not invite container restarts mid-cooldown.
    remaining -= slice;
  }
  return !signal.aborted;
}

export async function verifyProductionProvider(verify: () => Promise<void>, signal: AbortSignal, pause = abortablePause) {
  while (!signal.aborted) {
    try { await verify(); return !signal.aborted; }
    catch (error) {
      if (!(error instanceof BaleThrottled)) throw error;
      if (!await observeThrottle(error, signal, pause)) return false;
    }
  }
  return false;
}

export async function runProductionCycles({
  send, poll, signal, pause = abortablePause,
}: {
  send: () => Promise<void>; poll: () => Promise<string>; signal: AbortSignal;
  pause?: (delay: number, signal: AbortSignal) => Promise<void>;
}) {
  let failures = 0;
  while (!signal.aborted) {
    let delay = 1000;
    try {
      await send();
      if (signal.aborted) return;
      const result = await poll();
      if (result === 'disabled') throw new Error('Worker disabled.');
      if (result === 'waiting-for-map' || result === 'busy') delay = 10000;
      failures = 0;
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof BaleThrottled) {
        if (!await observeThrottle(error, signal, pause)) return;
        continue;
      }
      failures += 1;
      if (failures >= 5) throw new Error('Production Bale cycle failed repeatedly.');
      delay = Math.min(30000, 1000 * (2 ** failures));
    }
    if (!signal.aborted) {
      try { await pause(delay, signal); }
      catch { if (!signal.aborted) throw new Error('Production Bale worker wait failed.'); }
    }
  }
}

/** Reserve one existing cycle for queued paid work after four busy support cycles.
 *  This is internal scheduling, not a provider rate limit or additional send burst. */
export function createBaleDispatchCycle(
  sendSupport: () => Promise<boolean>,
  sendPaid: () => Promise<boolean>,
  signal: AbortSignal,
) {
  let busySupportCycles = 0;
  return async () => {
    if (signal.aborted) return;
    if (busySupportCycles >= 4) {
      busySupportCycles = 0;
      if (await sendPaid() || signal.aborted) return;
      if (await sendSupport()) busySupportCycles += 1;
      return;
    }
    if (await sendSupport()) { busySupportCycles += 1; return; }
    busySupportCycles = 0;
    if (!signal.aborted) await sendPaid();
  };
}

/** Alternate successful background deliveries while preserving one provider send slot. */
export function createBaleBackgroundDispatch(
  copies: () => Promise<boolean>,
  orders: () => Promise<boolean>,
  signal: AbortSignal,
) {
  let preferCopy = true;
  return async () => {
    if (signal.aborted) return false;
    const runCopy = async () => {
      if (!await copies()) return false;
      preferCopy = false;
      return true;
    };
    const runOrder = async () => {
      if (!await orders()) return false;
      preferCopy = true;
      return true;
    };
    if (preferCopy) return await runCopy() || (!signal.aborted && await runOrder());
    return await runOrder() || (!signal.aborted && await runCopy());
  };
}

async function main() {
  const input = await loadProductionSecret(productionSecretPath(process.env));
  const ownerWindow = baleOwnerWindow();
  const ownerOrder = baleOwnerOrder();
  let orderCutover = ownerOrder?.window.startsAt ?? paidOrderBaleCutover(process.env);
  const paidOrderChats = orderCutover ? [input.operators[0].chatId, input.operators[1].chatId] as const : undefined;
  const textCutover = baleOwnerTestRequested() ? null : baleTextCutover();
  const coordination = process.env.SUPPORT_CHAT_BALE_OPERATOR_COORDINATION === 'true';
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const prisma = new PrismaService({ log: [], errorFormat: 'minimal' });
  try {
    const api = createBaleHttp(input.token, (url, init) => fetch(url, {
      ...init, signal: AbortSignal.any([stop.signal, init.signal ?? stop.signal]),
    }), {
      productionThrottle: true,
      paidOrderChats,
      supportStatusRecipients: coordination ? input.operators.map(operator => operator.chatId) : [],
      supportTextRecipients: (textCutover || ownerWindow) ? input.operators.map(operator => operator.chatId) : [],
    });
    // Reject a wrong bot or an existing webhook. Exclusivity is a separate operator requirement.
    if (!await verifyProductionProvider(() => api.checkDedicatedBot(input.botId, input.botUsername), stop.signal)) return;
    // Keep an already-deployed schema check before processing any notice.
    await prisma.$queryRaw`SELECT 1 FROM "SupportChatBaleCursor" LIMIT 1`;
    if (orderCutover) {
      try { await prisma.$queryRaw`SELECT 1 FROM "BalePaidOrderDelivery" LIMIT 1`; }
      catch { orderCutover = null; console.warn('Paid-order notices remain disabled.'); }
    }
    if (coordination) await prisma.$queryRaw`SELECT 1 FROM "SupportChatBaleOperatorStatus" LIMIT 1`;
    console.info('Production Bale worker prerequisites verified.');
    const adapters = input.operators.map(operator => new SupportChatBaleAdapter(prisma, operator, api, textCutover, coordination ? input.operators : null, ownerWindow));
    await runProductionCycles({
      signal: stop.signal,
      send: createBaleDispatchCycle(async () => {
        await expandOneBaleNotice(prisma, input.operators);
        let busy = false;
        for (const adapter of adapters) {
          if (stop.signal.aborted) break;
          const state = await adapter.deliverOne();
          if (state !== 'empty') busy = true;
          if (state === 'uncertain') console.warn('Bale delivery uncertain; not resending.');
        }
        return busy;
      }, createBaleBackgroundDispatch(async () => {
        if (!coordination) return false;
        const status = await deliverOneOperatorStatus(prisma, input.operators, api.sendNotification);
        if (status === 'uncertain') console.warn('Bale operator copy delivery uncertain; not resending.');
        return status !== 'empty';
      }, async () => {
        if (!orderCutover) return false;
        try {
          const outcome = await processOnePaidOrderBale({ prisma, operators: input.operators, cutover: orderCutover,
            send: api.sendPaidOrderNotification, signal: stop.signal, ownerOrder });
          if (outcome === 'uncertain') console.warn('Bale paid-order delivery uncertain; not resending.');
          return outcome === 'sent' || outcome === 'uncertain';
        } catch (error) {
          if (error instanceof BaleThrottled) throw error;
          orderCutover = null;
          console.warn('Paid-order notices stopped; support chat remains available.');
          return false;
        }
      }, stop.signal), stop.signal),
      poll: () => pollBaleOnce({ prisma, expectedBotId: input.botId, poll: offset => api.poll(offset),
        accept: reply => acceptBaleOperatorReply(adapters, reply) }),
    });
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    await prisma.$disconnect().catch(() => console.warn('Production Bale database disconnect did not complete.'));
  }
}

if (require.main === module) {
  void main().catch(() => {
    console.error('Production Bale worker stopped. Check safe commissioning prerequisites.');
    process.exitCode = 1;
  });
}
