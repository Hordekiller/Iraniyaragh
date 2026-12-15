import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkStagingRun, loadStagingSecret, runBoundedCycles } from './support-chat-staging-runner';

const stage = { NODE_ENV: 'staging', SUPPORT_CHAT_STAGING_RUNNER: 'true' };

it('requires explicit staging and rejects a production DB, custom socket, or missing network approval', () => {
  expect(() => checkStagingRun('', stage)).toThrow();
  expect(() => checkStagingRun('--fake', { ...stage, NODE_ENV: 'production' })).toThrow();
  expect(checkStagingRun('--fake', stage)).toBe('--fake');
  expect(() => checkStagingRun('--staging-network', stage)).toThrow();
  const armed = { ...stage, SUPPORT_CHAT_STAGING_NETWORK: 'true', SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_BALE_POLLING_ENABLED: 'true' };
  expect(() => checkStagingRun('--staging-network', { ...armed, DATABASE_URL: 'postgresql://test@localhost/production' })).toThrow();
  expect(() => checkStagingRun('--staging-network', { ...armed, DATABASE_URL: 'postgresql://test@localhost/iraniyaragh_support_stage?host=remote.local' })).toThrow();
  expect(checkStagingRun('--staging-network', { ...armed, DATABASE_URL: 'postgresql://test@localhost/iraniyaragh_support_stage' })).toBe('--staging-network');
});

it('requires 0600 ownership, rejects symlinks and disallows the real bot username', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'support-stage-check-'));
  const config = { token: 'FICTIONAL:NOTREAL', botId: '44', botUsername: 'SyntheticStage_bot', operators: [{ senderId: '55', chatId: '66' }, { senderId: '77', chatId: '88' }] };
  try {
    const path = join(dir, 'private');
    await writeFile(path, JSON.stringify(config), { mode: 0o600 });
    expect(await loadStagingSecret(path)).toEqual(config);
    const link = join(dir, 'link');
    await symlink(path, link);
    await expect(loadStagingSecret(link)).rejects.toThrow();
    const publicFile = join(dir, 'public');
    await writeFile(publicFile, JSON.stringify(config), { mode: 0o644 });
    await expect(loadStagingSecret(publicFile)).rejects.toThrow();
    await writeFile(path, JSON.stringify({ ...config, botUsername: 'Iraniyaragh_bot' }));
    await expect(loadStagingSecret(path)).rejects.toThrow();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('backs off consecutive errors, stops after five attempts, and aborts without another poll', async () => {
  const signal = new AbortController();
  const pause = vi.fn(async () => undefined);
  const poll = vi.fn(async () => 'empty');
  const failing = vi.fn(async () => { throw new Error('test failure'); });
  await expect(runBoundedCycles({ send: failing, poll, signal: signal.signal, pause })).rejects.toThrow('repeated failures');
  expect(failing).toHaveBeenCalledTimes(5);
  expect(pause.mock.calls.map(args => (args as unknown[])[0])).toEqual([2000, 4000, 8000, 16000]);
  expect(poll).not.toHaveBeenCalled();
  await runBoundedCycles({ send: async () => { signal.abort(); return 'empty'; }, poll, signal: signal.signal, pause });
  expect(poll).not.toHaveBeenCalled();
});
