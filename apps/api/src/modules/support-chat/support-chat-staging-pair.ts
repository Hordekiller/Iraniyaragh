import { randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rm } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { allowedSupportPilotHandle as validHandle } from './support-chat-bale-pilot';
import { createBaleHttp } from './support-chat-bale-http';

export const STAGING_PAIR_REVISION = 'v9-two-operators';

type BotPort = Pick<ReturnType<typeof createBaleHttp>, 'discoverDedicatedBot' | 'poll'>;
type Pairing = { botId: string; botUsername: string; operatorSenderId: string; operatorChatId: string };
type JsonObject = Record<string, unknown>;
const object = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const validId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const validIdString = (value: string) => /^[1-9][0-9]{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
const challengeWindowMs = 120000;
const confirmationWindowMs = 60000;

export function assertPairEnvironment(mode: string, args: NodeJS.ProcessEnv) {
  if (
    !['--fake', '--staging-pair'].includes(mode) ||
    args.NODE_ENV !== 'staging' ||
    args.SUPPORT_CHAT_STAGING_RUNNER !== 'true' ||
    (mode === '--staging-pair' && args.SUPPORT_CHAT_STAGING_PAIR_NETWORK !== 'true')
  ) throw new Error('Pairing requires explicit isolated staging opt-in.');
}

export async function deriveStagingPair({
  handle, port, showChallenge, verifyInPrivate, now = Date.now, monotonic = () => performance.now(), pause = sleep, excluded = [],
}: {
  handle: string; port: BotPort; showChallenge: (text: string) => void;
  verifyInPrivate: (pair: Pairing, confirmationMs: number) => Promise<boolean>;
  monotonic?: () => number; excluded?: readonly Pairing[];
  now?: () => number;
  pause?: (delay: number) => Promise<unknown>;
}): Promise<Pairing> {
  if (!validHandle(handle)) throw new Error('Specify the exact approved pilot bot username without @.');
  const botId = await port.discoverDedicatedBot(handle);
  if (!validIdString(botId)) throw new Error('Invalid confirmed staging bot identity.');
  const start = now();
  const deadline = monotonic() + challengeWindowMs;
  const challenge = '/pair ' + randomBytes(16).toString('hex');
  showChallenge(challenge);
  // Never send messages or acknowledge an offset during pairing. Use only a
  // fresh, dedicated bot whose small first batch can be inspected read-only.
  while (monotonic() < deadline) {
    const updates = await port.poll(0, deadline - monotonic());
    if (monotonic() >= deadline) break;
    const matches = new Map<string, Pairing>();
    for (const raw of updates) {
      const msg = object(object(raw)?.message);
      const from = object(msg?.from);
      const chat = object(msg?.chat);
      if (!msg || msg.text !== challenge || chat?.type !== 'private' || from?.is_bot !== false ||
        !validId(chat.id) || !validId(from.id) || msg.sender_chat || msg.forward_date || msg.forward_from ||
        msg.forward_from_chat || msg.forward_from_message_id || msg.reply_to_message ||
        typeof msg.date !== 'number' || !Number.isSafeInteger(msg.date) ||
        msg.date < Math.floor(start / 1000) || msg.date > Math.floor(now() / 1000)) continue;
      const pair = { botId, botUsername: handle, operatorSenderId: String(from.id), operatorChatId: String(chat.id) };
      if (excluded.some(other => other.operatorSenderId === pair.operatorSenderId || other.operatorChatId === pair.operatorChatId)) {
        throw new Error('The two operators must use distinct private accounts and chats.');
      }
      matches.set(pair.operatorSenderId + ':' + pair.operatorChatId, pair);
    }
    if (matches.size > 1) throw new Error('Ambiguous private challenge; pairing refused.');
    const pair = matches.values().next().value;
    if (pair) {
      const confirmBy = monotonic() + confirmationWindowMs;
      if (!(await verifyInPrivate(pair, confirmationWindowMs)) || monotonic() >= confirmBy) throw new Error('Pairing was not confirmed before expiry.');
      return pair;
    }
    if (updates.length === 100) throw new Error('The first provider batch is full and omits the challenge. No updates were acknowledged.');
    await pause(Math.max(0, Math.min(1250, deadline - monotonic())));
  }
  throw new Error('No matching private challenge before the staging timeout.');
}

export async function storeStagingPairs(path: string, token: string, pairs: readonly [Pairing, Pairing]) {
  const [first, second] = pairs;
  if (!isAbsolute(path) || path !== resolve(path) || !validHandle(first.botUsername) ||
    first.botId !== second.botId || first.botUsername !== second.botUsername ||
    first.operatorSenderId === second.operatorSenderId || first.operatorChatId === second.operatorChatId ||
    ![first.botId, first.operatorSenderId, first.operatorChatId, second.operatorSenderId, second.operatorChatId].every(validIdString) ||
    !/^[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)?$/.test(token) || token.length > 200) throw new Error('Invalid paired output.');
  const parent = dirname(path);
  const info = await lstat(parent);
  if ((await realpath(parent)) !== parent || !info.isDirectory() || (info.mode & 0o777) !== 0o700 ||
      info.uid !== process.getuid?.()) throw new Error('Pairing directory must be a real private owner-only directory.');
  const temporary = parent + '/.support-pair-' + randomBytes(16).toString('hex');
  await mkdir(temporary, { mode: 0o700 });
  const temporaryFile = temporary + '/secret';
  try {
    const file = await open(temporaryFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await file.writeFile(JSON.stringify({ token, botId: first.botId, botUsername: first.botUsername,
        operators: pairs.map(pair => ({ senderId: pair.operatorSenderId, chatId: pair.operatorChatId })) }) + '\n', 'utf8');
      await file.sync();
    } finally { await file.close(); }
    // Linking a complete fsynced file atomically refuses overwrite or partial enrollment.
    await link(temporaryFile, path);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

async function pairCli() {
  const mode = process.argv[2] ?? '';
  assertPairEnvironment(mode, process.env);
  if (mode === '--fake') {
    let candidate = '';
    const clock = () => 1800000000000;
    const obtain = (senderId: number, excluded: readonly Pairing[]) => deriveStagingPair({
      handle: 'SyntheticStage_bot',
      now: clock, excluded,
      showChallenge: challenge => { candidate = challenge; },
      verifyInPrivate: async row => row.operatorSenderId === String(senderId),
      port: {
        discoverDedicatedBot: async () => '20',
        poll: async offset => {
          if (offset !== 0) throw new Error('Fake pairing offset must be zero.');
          return [{ message: { text: candidate, date: clock() / 1000, from: { id: senderId, is_bot: false }, chat: { id: senderId + 1, type: 'private' } } }];
        },
      },
    });
    const first = await obtain(21, []);
    const second = await obtain(23, [first]);
    if (first.operatorChatId !== '22' || second.operatorChatId !== '24') throw new Error('Synthetic pair mismatch.');
    console.info('Fake-only two-operator private pairing passed; nothing stored.');
    return;
  }
  const handle = process.argv[3] ?? '';
  const path = process.env.SUPPORT_CHAT_STAGING_SECRET_FILE ?? '';
  if (!validHandle(handle) || !isAbsolute(path) || process.stdin.isTTY) throw new Error('Use hidden token input and dedicated staging handle.');
  let token = '';
  for await (const chunk of process.stdin) {
    token += String(chunk);
    if (token.length > 256) throw new Error('Invalid private input.');
  }
  token = token.trim();
  const ttyInput = createReadStream('/dev/tty');
  const ttyOutput = createWriteStream('/dev/tty');
  const tty = createInterface({ input: ttyInput, output: ttyOutput, terminal: true });
  const pairingAbort = AbortSignal.timeout(2 * (challengeWindowMs + confirmationWindowMs) + 35000);
  try {
    // Pairing alone needs read-only getMe/getWebhookInfo/getUpdates. Do not
    // arm any worker, outbox, sendMessage or registration in this command.
    const http = createBaleHttp(token, (url, init) => fetch(url, { ...init,
      signal: AbortSignal.any([pairingAbort, init.signal ?? pairingAbort]),
    }), { pairingOnly: true });
    const obtain = (position: number, excluded: readonly Pairing[]) => deriveStagingPair({
      handle, port: http, excluded,
      showChallenge: challenge => ttyOutput.write('Operator ' + position + ' must send only this challenge in their own private Bale chat:\n' + challenge + '\n'),
      verifyInPrivate: async (row, confirmationMs) => (await tty.question(
        'Compare in your private Bale conversation. Type CONFIRM ' + row.operatorSenderId + ':' + row.operatorChatId + ' to bind it: ',
        { signal: AbortSignal.any([pairingAbort, AbortSignal.timeout(confirmationMs)]) },
      )).trim() === 'CONFIRM ' + row.operatorSenderId + ':' + row.operatorChatId,
    });
    const first = await obtain(1, []);
    const second = await obtain(2, [first]);
    await storeStagingPairs(path, token, [first, second]);
    console.info('Two verified staging operator bindings stored in one owner-only file.');
  } finally { tty.close(); ttyInput.destroy(); ttyOutput.end(); }
}

if (require.main === module) {
  void pairCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : '';
    const safe = new Set([
      'The first provider batch is full and omits the challenge. No updates were acknowledged.',
      'No matching private challenge before the staging timeout.',
      'Pairing was not confirmed before expiry.',
      'The two operators must use distinct private accounts and chats.',
      'Ambiguous private challenge; pairing refused.',
    ]);
    console.error(safe.has(message) ? message : 'Staging pairing did not complete. No partial operator binding was intentionally stored.');

    process.exitCode = 1;
  });
}
