import { describe, expect, it, vi } from 'vitest';
import { parseProductionSecret, productionSecretPath, runProductionCycles } from './support-chat-production-runner';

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
