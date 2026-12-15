import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PrismaService } from '../../database/prisma.service';
import { allowedSupportPilotHandle, requireExclusiveOwnerPilot } from './support-chat-bale-pilot';
import { acceptBaleOperatorReply, expandOneBaleNotice, SupportChatBaleAdapter, type BaleOperator } from './support-chat-bale.adapter';
import { createBaleHttp, pollBaleOnce } from './support-chat-bale-http';

type Mode = '--fake' | '--check-secret' | '--staging-network';
type StagingSecret = { token: string; botId: string; botUsername: string; operators: [BaleOperator, BaleOperator] };
const fakeNotice = 'پیام جدید پشتیبانی در وب‌سایت ایرانی یراق.';
const STAGING_DB = 'iraniyaragh_support_stage';

export function checkStagingRun(mode: string, env: NodeJS.ProcessEnv): Mode {
  if (
    !['--fake', '--check-secret', '--staging-network'].includes(mode) ||
    env.NODE_ENV !== 'staging' ||
    env.SUPPORT_CHAT_STAGING_RUNNER !== 'true'
  ) throw new Error('Support worker requires explicit isolated staging opt-in.');
  if (mode === '--staging-network') {
    if (env.SUPPORT_CHAT_STAGING_NETWORK !== 'true' || env.SUPPORT_CHAT_ENABLED !== 'true' ||
        env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED !== 'true' || env.SUPPORT_CHAT_BALE_POLLING_ENABLED !== 'true') {
      throw new Error('Staging network authorization is missing.');
    }
    const url = new URL(env.DATABASE_URL ?? 'about:blank');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/' + STAGING_DB || url.searchParams.has('host')) {
      throw new Error('An isolated loopback support staging database is required.');
    }
  }
  return mode as Mode;
}

export async function loadStagingSecret(path: string | undefined): Promise<StagingSecret> {
  if (!path || !isAbsolute(path)) throw new Error('Use an absolute private staging secret file.');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > 4096 || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) {
      throw new Error('The staging secret must be a regular owner-only file.');
    }
    const raw: unknown = JSON.parse(await handle.readFile('utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid staging secret shape.');
    const { token, botId, botUsername, operators } = raw as Partial<StagingSecret>;
    const id = (value: string | undefined): value is string => typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value);
    if (Object.keys(raw).length !== 4 || !id(botId) || !Array.isArray(operators) || operators.length !== 2 ||
      operators.some(row => !row || Object.keys(row).length !== 2 || !id(row.senderId) || !id(row.chatId)) ||
      operators[0].senderId === operators[1].senderId || operators[0].chatId === operators[1].chatId ||
      typeof botUsername !== 'string' || !allowedSupportPilotHandle(botUsername) ||
      typeof token !== 'string' || token.length > 200 || !/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(token)) {
      throw new Error('Invalid test-bot identity or registration fields.');
    }
    return { token, botId, botUsername, operators };
  } finally { await handle.close(); }
}

export async function runBoundedCycles({
  send, poll, signal, pause = (delay, signal) => sleep(delay, undefined, { signal }), now = Date.now, maxCycles = 80,
}: {
  send: () => Promise<string>; poll: () => Promise<string>; signal: AbortSignal;
  pause?: (delay: number, signal: AbortSignal) => Promise<void>; now?: () => number; maxCycles?: number;
}) {
  const started = now();
  let errors = 0;
  let completed = 0;
  for (; completed < maxCycles && !signal.aborted && now() - started < 30 * 60_000; completed += 1) {
    let delay = 1000;
    try {
      await send();
      if (signal.aborted) break;
      const result = await poll();
      delay = result === 'waiting-for-map' ? 10000 : 1000;
      errors = 0;
    } catch {
      errors += 1;
      if (errors >= 5) throw new Error('Support staging worker stopped after repeated failures.');
      delay = Math.min(30000, 1000 * (2 ** errors));
    }
    if (!signal.aborted) {
      try { await pause(delay, signal); }
      catch { if (!signal.aborted) throw new Error('Support staging wait failed.'); }
    }
  }
  return completed;
}

async function main() {
  const mode = checkStagingRun(process.argv[2] ?? '', process.env);
  if (mode === '--fake') {
    Object.assign(process.env, {
      SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_BALE_POLLING_ENABLED: 'true',
    });
    let calls = 0;
    const fake = createBaleHttp('TEST:NOT_REAL', async url => {
      calls += 1;
      const result = url.endsWith('/sendMessage') ? { message_id: 11, chat: { id: 33, type: 'private' } } : [];
      return { ok: true, json: async () => ({ ok: true, result }) };
    });
    await runBoundedCycles({
      send: () => fake.sendNotification({ chatId: '33', text: fakeNotice }),
      poll: async () => { await fake.poll(0); return 'empty'; },
      signal: AbortSignal.timeout(2000), maxCycles: 1, pause: async () => undefined,
    });
    if (calls !== 2) throw new Error('Fake staging transport check failed.');
    console.info('Fake-only staging check passed.');
    return;
  }
  const input = await loadStagingSecret(process.env.SUPPORT_CHAT_STAGING_SECRET_FILE);
  if (mode === '--check-secret') {
    console.info('Private staging secret shape and file checks passed; no network request sent.');
    return;
  }

  // Approval that a webhook is empty does not prove no other poller exists.
  requireExclusiveOwnerPilot(input.botUsername);
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const prisma = new PrismaService();
  try {
    const api = createBaleHttp(input.token, (url, init) => fetch(url, { ...init,
      signal: AbortSignal.any([shutdown.signal, init.signal ?? shutdown.signal]),
    }));
    await api.checkDedicatedBot(input.botId, input.botUsername);
    const adapters = input.operators.map(operator => new SupportChatBaleAdapter(prisma, operator, api));
    const completed = await runBoundedCycles({
      send: async () => {
        await expandOneBaleNotice(prisma, input.operators);
        for (const adapter of adapters) {
          if (shutdown.signal.aborted) break;
          await adapter.deliverOne();
        }
        return 'processed';
      }, signal: shutdown.signal,
      poll: () => pollBaleOnce({ prisma, expectedBotId: input.botId, poll: offset => api.poll(offset), accept: reply => acceptBaleOperatorReply(adapters, reply) }),
    });
    console.info('Support staging worker stopped. Cycles:', completed);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main().catch(() => {
    // All errors are intentionally reduced to a fixed diagnostic. The original
    // cause could contain a secret URL, provider output, or database endpoint.
    console.error('Support worker did not run or stopped. Check local staging prerequisites.');
    process.exitCode = 1;
  });
}
