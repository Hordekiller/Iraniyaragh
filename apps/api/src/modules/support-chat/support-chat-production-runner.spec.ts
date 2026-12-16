import { describe, expect, it, vi } from 'vitest';
import { BaleThrottled } from './support-chat-bale-throttle';
import { parseProductionSecret, productionSecretPath, runProductionCycles, verifyProductionProvider } from './support-chat-production-runner';

const secret = {
  token: 'TEST:NOT_REAL', botId: '123', botUsername: 'Iraniyaragh_bot',
  operators: [{ senderId: '1', chatId: '11' }, { senderId: '2', chatId: '22' }],
};
const enabled = {
  NODE_ENV: 'production', SUPPORT_CHAT_PROD_WORKER: 'true', SUPPORT_CHAT_PROD_EXCLUSIVE_BOT: 'true',
  SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_BALE_POLLING_ENABLED: 'true',
  SUPPORT_CHAT_PROD_SECRET_FILE: '/run/support-bale/private.json',
};
describe('production Bale commissioning', () => {
  it('fails closed outside the explicit dedicated production worker configuration', () => {
    expect(productionSecretPath(enabled)).toBe(enabled.SUPPORT_CHAT_PROD_SECRET_FILE);
    for (const key of Object.keys(enabled)) expect(() => productionSecretPath({ ...enabled, [key]: '' })).toThrow();
    for (const key of ['SUPPORT_CHAT_BALE_TEXT_ENABLED', 'SUPPORT_CHAT_STAGING_NETWORK',
      'SUPPORT_CHAT_STAGING_PAIR_NETWORK', 'SUPPORT_CHAT_STAGING_RUNNER']) {
      expect(() => productionSecretPath({ ...enabled, [key]: 'true' })).toThrow();
    }
    expect(() => productionSecretPath({ ...enabled, SUPPORT_CHAT_PROD_SECRET_FILE: 'relative.json' })).toThrow();
  });

  it('requires the selected production bot and exactly two independently bound accounts', () => {
    expect(parseProductionSecret(secret)).toEqual(secret);
    const [a, b] = secret.operators;
    for (const v of [
      { ...secret, botUsername: 'OtherBot' }, { ...secret, token: 'TEST/NOT_REAL' },
      { ...secret, operators: [a] }, { ...secret, operators: [a, a] },
      { ...secret, operators: [a, { ...b, senderId: a.senderId }] },
      { ...secret, operators: [a, { ...b, chatId: a.chatId }] },
    ]) expect(() => parseProductionSecret(v)).toThrow();
  });

  it('does not poll after shutdown begins during delivery', async () => {
    const stop = new AbortController();
    const poll = vi.fn(async () => 'empty');
    await runProductionCycles({ send: async () => stop.abort(), poll, signal: stop.signal });
    expect(poll).not.toHaveBeenCalled();
  });

  it('backs off repeated failures and redacts provider errors', async () => {
    const signal = new AbortController().signal;
    const pause = vi.fn(async () => undefined);
    const poll = vi.fn(async () => { throw new Error('test-only-placeholder-sensitive-string'); });
    await expect(runProductionCycles({ send: async () => undefined, poll, signal, pause }))
      .rejects.toThrow('Production Bale cycle failed repeatedly.');
    expect(poll).toHaveBeenCalledTimes(5);
    expect(pause.mock.calls).toHaveLength(4);
  });

  it('allows the mapped-notice deferral to settle before the next cycle', async () => {
    const stop = new AbortController();
    const pause = vi.fn(async (ms: number) => { expect(ms).toBe(10000); stop.abort(); });
    await runProductionCycles({ send: async () => undefined, poll: async () => 'waiting-for-map', signal: stop.signal, pause });
    expect(pause).toHaveBeenCalledTimes(1);
  });
});

it('holds the whole worker on a delivery or poll throttle, with one sequential cooldown', async () => {
  for (const phase of ['send', 'poll']) {
    const stop = new AbortController();
    const events: string[] = [];
    let throttled = false;
    const run = async (target: string) => {
      events.push(target);
      if (target === phase && !throttled) {
        throttled = true;
        throw new BaleThrottled(125_000);
      }
    };
    await runProductionCycles({
      signal: stop.signal,
      send: () => run('send'),
      poll: async () => { await run('poll'); stop.abort(); return 'empty'; },
      pause: async delay => { events.push(String(delay)); },
    });
    expect(events).toEqual(['send', ...(phase === 'poll' ? ['poll'] : []), '60000', '60000', '5000', 'send', 'poll']);
  }
});

it('does not restart on a naked startup 429 and waits before rechecking a valid hint', async () => {
  const signal = new AbortController().signal;
  const noHint = vi.fn().mockRejectedValue(new BaleThrottled(null));
  const pause = vi.fn(async () => undefined);
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    await expect(verifyProductionProvider(noHint, signal, pause)).resolves.toBe(false);
    expect(noHint).toHaveBeenCalledOnce();
    expect(pause).not.toHaveBeenCalled();
    const events: string[] = [];
    const verify = vi.fn().mockImplementationOnce(async () => {
      events.push('verify'); throw new BaleThrottled(95_000);
    }).mockImplementationOnce(async () => { events.push('verify'); });
    await expect(verifyProductionProvider(verify, signal, async ms => { events.push(String(ms)); })).resolves.toBe(true);
    expect(events).toEqual(['verify', '60000', '35000', 'verify']);
  } finally { warning.mockRestore(); }
});

it('returns without another provider check if the worker shuts down during cooldown', async () => {
  const stop = new AbortController();
  const verify = vi.fn().mockRejectedValue(new BaleThrottled(95_000));
  await expect(verifyProductionProvider(verify, stop.signal, async () => { stop.abort(); })).resolves.toBe(false);
  expect(verify).toHaveBeenCalledOnce();
});
