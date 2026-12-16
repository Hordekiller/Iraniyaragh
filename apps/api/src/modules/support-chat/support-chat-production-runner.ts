import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../database/prisma.service';
import { acceptBaleOperatorReply, expandOneBaleNotice, SupportChatBaleAdapter, type BaleOperator } from './support-chat-bale.adapter';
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

async function main() {
  const input = await loadProductionSecret(productionSecretPath(process.env));
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const prisma = new PrismaService({ log: [], errorFormat: 'minimal' });
  try {
    const api = createBaleHttp(input.token, (url, init) => fetch(url, {
      ...init, signal: AbortSignal.any([stop.signal, init.signal ?? stop.signal]),
    }), { productionThrottle: true });
    // Reject a wrong bot or an existing webhook. Exclusivity is a separate operator requirement.
    if (!await verifyProductionProvider(() => api.checkDedicatedBot(input.botId, input.botUsername), stop.signal)) return;
    // Keep an already-deployed schema check before processing any notice.
    await prisma.$queryRaw`SELECT 1 FROM "SupportChatBaleCursor" LIMIT 1`;
    console.info('Production Bale worker prerequisites verified.');
    const adapters = input.operators.map(operator => new SupportChatBaleAdapter(prisma, operator, api));
    await runProductionCycles({
      signal: stop.signal,
      send: async () => {
        await expandOneBaleNotice(prisma, input.operators);
        for (const adapter of adapters) {
          if (stop.signal.aborted) return;
          const state = await adapter.deliverOne();
          if (state === 'uncertain') console.warn('Bale delivery uncertain; not resending.');
        }
      },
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
