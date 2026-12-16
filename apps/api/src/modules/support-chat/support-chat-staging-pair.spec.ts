import { constants } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createBaleHttp } from './support-chat-bale-http';
import { assertPairEnvironment, deriveStagingPair, storeStagingPairs } from './support-chat-staging-pair';

const start = 1800000000000;
const handle = 'SyntheticStage_bot';
const stage = { NODE_ENV: 'staging', SUPPORT_CHAT_STAGING_RUNNER: 'true', SUPPORT_CHAT_STAGING_PAIR_NETWORK: 'true' };
const privateReply = (text: string, sender = 21) => ({ message: {
  text, date: start / 1000, from: { id: sender, is_bot: false }, chat: { id: sender + 1, type: 'private' },
} });
afterEach(() => vi.unstubAllEnvs());

it('guards staging pairing without weakening disabled network behavior', () => {
  expect(() => assertPairEnvironment('--staging-pair', { ...stage, NODE_ENV: 'production' })).toThrow();
  expect(() => assertPairEnvironment('--staging-pair', { ...stage, SUPPORT_CHAT_STAGING_PAIR_NETWORK: '' })).toThrow();
  expect(() => assertPairEnvironment('--staging-pair', stage)).not.toThrow();
});

it('validates provider identity and empty webhook with fixed-host injected HTTP only and refuses an acknowledgement or send', async () => {
  for (const [key, value] of Object.entries(stage)) vi.stubEnv(key, value);
  const fake = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { id: 20, is_bot: true, username: handle } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { url: '' } }) });
  const api = createBaleHttp('TEST:NOT_REAL', fake, { pairingOnly: true });
  await expect(api.discoverDedicatedBot(handle)).resolves.toBe('20');
  await expect(api.poll(1)).rejects.toThrow('cursor');
  await expect(api.sendNotification({ chatId: '22', text: '#پشتیبانی\nپیام جدید پشتیبانی در وب‌سایت ایرانی یراق.' })).rejects.toThrow('disabled');
  expect(fake.mock.calls.map(args => args[0])).toEqual(['https://tapi.bale.ai/botTEST:NOT_REAL/getMe', 'https://tapi.bale.ai/botTEST:NOT_REAL/getWebhookInfo']);
});

it('derives IDs from an exact confirmed private challenge and stores the result once at 0600', async () => {
  let challenge = '';
  const verifyInPrivate = vi.fn().mockResolvedValue(true);
  const pair = await deriveStagingPair({
    handle, showChallenge: value => { challenge = value; }, verifyInPrivate, now: () => start,
    port: { discoverDedicatedBot: vi.fn().mockResolvedValue('20'), poll: async offset => {
      expect(offset).toBe(0);
      return [privateReply('/pair wrong', 18), privateReply(challenge)];
    } },
  });
  expect(challenge).toMatch(/^\/pair [a-f0-9]{32}$/);
  expect(pair).toEqual({ botId: '20', botUsername: handle, operatorSenderId: '21', operatorChatId: '22' });
  expect(verifyInPrivate).toHaveBeenCalledOnce();
  const local = await mkdtemp(join(tmpdir(), 'support-pair-test-'));
  try {
    const path = join(local, 'pair.json');
    const second = { ...pair, operatorSenderId: '23', operatorChatId: '24' };
    await storeStagingPairs(path, 'TEST:NOT_REAL', [pair, second]);
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const metadata = await file.stat();
      expect(metadata.isFile()).toBe(true);
      expect(metadata.mode & 0o777).toBe(0o600);
      expect(JSON.parse(await file.readFile('utf8'))).toEqual({ token: 'TEST:NOT_REAL', botId: '20', botUsername: handle, operators: [{ senderId: '21', chatId: '22' }, { senderId: '23', chatId: '24' }] });
    } finally { await file.close(); }
    await expect(storeStagingPairs(path, 'TEST:SECOND', [pair, second])).rejects.toThrow();
  } finally { await rm(local, { recursive: true, force: true }); }
});

it('rejects ambiguity, operator non-confirmation, expiry, and group or forwarded challenges', async () => {
  let challenge = '';
  const showChallenge = (text: string) => { challenge = text; };
  let mono = 0;
  const common = { handle, showChallenge, now: () => start, monotonic: () => mono, pause: async () => { mono += 30000; } };
  const identity = { discoverDedicatedBot: async () => '20' };
  await expect(deriveStagingPair({ ...common, verifyInPrivate: async () => true,
    port: { ...identity, poll: async () => [privateReply(challenge), privateReply(challenge, 27)] } })).rejects.toThrow('Ambiguous');
  await expect(deriveStagingPair({ ...common, verifyInPrivate: async () => false,
    port: { ...identity, poll: async () => [privateReply(challenge)] } })).rejects.toThrow('not confirmed');
  let ticks = 0;
  await expect(deriveStagingPair({ ...common, monotonic: () => ticks++ > 0 ? 120001 : 0, verifyInPrivate: async () => true,
    port: { ...identity, poll: async () => [privateReply(challenge)] } })).rejects.toThrow('timeout');
  await expect(deriveStagingPair({ ...common, verifyInPrivate: async () => true, port: { ...identity, poll: async () => {
    const message = privateReply(challenge).message;
    return [{ message: { ...message, chat: { id: 22, type: 'group' } } }, { message: { ...message, forward_date: message.date } }];
  } } })).rejects.toThrow('timeout');
});

it('rejects a mismatched bot and does not change a nonempty webhook', async () => {
  for (const [key, value] of Object.entries(stage)) vi.stubEnv(key, value);
  const fake = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { id: 20, is_bot: true, username: handle } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { url: 'https://fake-not-contacted.invalid' } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { id: 20, is_bot: true, username: 'UnintendedStage_bot' } }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { url: '' } }) });
  const api = createBaleHttp('TEST:NOT_REAL', fake, { pairingOnly: true });
  await expect(api.discoverDedicatedBot(handle)).rejects.toThrow('channel mode');
  await expect(api.discoverDedicatedBot(handle)).rejects.toThrow('identity');
  expect(fake.mock.calls.map(args => String(args[0]).split('/').at(-1))).toEqual(['getMe', 'getWebhookInfo', 'getMe', 'getWebhookInfo']);
});

it('requires explicit owner-bot permission for read-only private pairing and never acknowledges an update', async () => {
  let challenge = '';
  const provider = {
    discoverDedicatedBot: vi.fn().mockResolvedValue('20'),
    poll: vi.fn(async () => [privateReply(challenge)]),
  };
  const flow = { handle: 'Iraniyaragh_bot', now: () => start, showChallenge: (value: string) => { challenge = value; },
    verifyInPrivate: async () => true, port: provider,
  };
  for (const [key, value] of Object.entries(stage)) vi.stubEnv(key, value);
  vi.stubEnv('SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT', '');
  await expect(deriveStagingPair(flow)).rejects.toThrow('approved pilot');
  expect(provider.discoverDedicatedBot).not.toHaveBeenCalled();
  vi.stubEnv('SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT', 'true');
  await expect(deriveStagingPair(flow)).resolves.toMatchObject({ botUsername: 'Iraniyaragh_bot', operatorChatId: '22' });
  expect(provider.poll.mock.calls).toEqual([[0, expect.any(Number)]]);
});

it('waits the full monotonic window with fast replies and safely refuses a saturated initial batch', async () => {
  let monotonic = 0;
  let challenge = '';
  const provider = {
    discoverDedicatedBot: async () => '20',
    poll: vi.fn(async () => monotonic < 90000 ? [] : [privateReply(challenge)]),
  };
  const flow = { handle, now: () => start, monotonic: () => monotonic,
    pause: async (delay: number) => { expect(delay).toBeGreaterThan(0); monotonic += delay; },
    showChallenge: (value: string) => { challenge = value; }, verifyInPrivate: async () => true,
  };
  const paired = await deriveStagingPair({ ...flow, port: provider });
  expect(paired.operatorSenderId).toBe('21');
  expect(provider.poll.mock.calls.length).toBeGreaterThan(8);
  expect(monotonic).toBeGreaterThanOrEqual(90000);
  const saturated = { discoverDedicatedBot: async () => '20', poll: vi.fn(async () => Array.from({ length: 100 }, () => ({}))) };
  await expect(deriveStagingPair({ ...flow, port: saturated })).rejects.toThrow('first provider batch is full');
  expect(saturated.poll.mock.calls).toEqual([[0, 120000]]);
  await expect(deriveStagingPair({ ...flow, excluded: [paired], port: provider })).rejects.toThrow('distinct private accounts');
});
