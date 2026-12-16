import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import { BaleThrottled } from './support-chat-bale-throttle';
import { SupportChatBaleAdapter } from './support-chat-bale.adapter';
import { requireSupportOperator } from './support-chat-staff.controller';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';

const operator = { senderId: '44', chatId: '55' };
const update = { senderId: '44', chatId: '55', chatType: 'private', eventId: '100', replyToProviderMessageId: '200', text: 'جواب' };
const enable = () => { vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true'); vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true'); };
afterEach(() => vi.unstubAllEnvs());

it('never calls transport unless both feature flags are enabled and settles unknown outcomes once', async () => {
  const write = vi.fn();
  const tx = vi.fn(async callback => callback({
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'notice-1' }]),
  }));
  const sendNotification = vi.fn().mockRejectedValue(new Error('timeout'));
  const adapter = new SupportChatBaleAdapter({ $transaction: tx, $executeRaw: write } as unknown as PrismaService, operator, { sendNotification });
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', '');
  expect(await adapter.deliverOne()).toBe('disabled');
  expect(sendNotification).not.toHaveBeenCalled();
  enable();
  expect(await adapter.deliverOne()).toBe('uncertain');
  expect(sendNotification).toHaveBeenCalledOnce();
  expect(sendNotification).toHaveBeenCalledWith({ chatId: '55', text: '#پشتیبانی\nپیام جدید پشتیبانی در وب‌سایت ایرانی یراق.' });
  expect(write.mock.calls[0][1]).toBe('notice-1');
});

it('guards mapping and stores the provider event and exact site reply within one transaction', async () => {
  enable();
  const read = vi.fn().mockResolvedValue([{ conversationId: 'thread-1' }]);
  const write = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  const tx = vi.fn(async callback => callback({ $queryRaw: read, $executeRaw: write }));
  const adapter = new SupportChatBaleAdapter({ $transaction: tx } as unknown as PrismaService, operator, { sendNotification: vi.fn() });
  expect(await adapter.acceptAuthenticatedReply({ ...update, senderId: '12' })).toBe('ignored');
  expect(tx).not.toHaveBeenCalled();
  expect(await adapter.acceptAuthenticatedReply(update)).toBe('posted');
  expect(await adapter.acceptAuthenticatedReply(update)).toBe('duplicate');
  expect(read.mock.calls[0].slice(1)).toEqual(['44', '55', '200']);
  expect(write.mock.calls[1].slice(2)).toEqual(['thread-1', 'bale:44:55:100', 'جواب']);
  expect(write).toHaveBeenCalledTimes(3);
});

it('staff fallback is limited to the exact configured operator and denied by default', () => {
  const current = { userId: 'one-operator' } as AuthPrincipalContext;
  vi.stubEnv('SUPPORT_CHAT_ENABLED', '');
  vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_ID', 'one-operator');
  expect(() => requireSupportOperator(current)).toThrow('Not Found');
  enable();
  expect(() => requireSupportOperator({ ...current, userId: 'not-operator' })).toThrow('Not Found');
  expect(() => requireSupportOperator(current)).not.toThrow();
});

it('admits only two explicitly configured site staff identities, not the legacy fallback', () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_ID', 'legacy');
  vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS', 'staff-a,staff-b');
  const account = (userId: string) => ({ userId }) as Parameters<typeof requireSupportOperator>[0];
  expect(() => requireSupportOperator(account('staff-a'))).not.toThrow();
  expect(() => requireSupportOperator(account('staff-b'))).not.toThrow();
  expect(() => requireSupportOperator(account('bale-operator'))).toThrow('Not Found');
  expect(() => requireSupportOperator(account('legacy'))).toThrow('Not Found');
  for (const invalid of ['', 'staff-a', 'staff-a,staff-a', 'staff-a,staff-b,staff-c']) {
    vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS', invalid);
    expect(() => requireSupportOperator(account('staff-a'))).toThrow('Not Found');
  }
});

it('preserves uncertainty before passing a provider throttle to the worker, never resending the claim', async () => {
  enable();
  const events: string[] = [];
  const throttle = new BaleThrottled(60_000);
  const write = vi.fn(async sql => {
    expect(String(sql)).toContain("'UNCERTAIN'");
    events.push('uncertain');
  });
  const claim = vi.fn().mockResolvedValueOnce([{ id: 'notice-1' }]).mockResolvedValueOnce([]);
  const tx = vi.fn(async callback => callback({ $executeRaw: vi.fn(), $queryRaw: claim }));
  const sendNotification = vi.fn(async () => { events.push('send'); throw throttle; });
  const adapter = new SupportChatBaleAdapter({ $transaction: tx, $executeRaw: write } as unknown as PrismaService, operator, { sendNotification });
  await expect(adapter.deliverOne()).rejects.toBe(throttle);
  expect(events).toEqual(['send', 'uncertain']);
  await expect(adapter.deliverOne()).resolves.toBe('empty');
  expect(sendNotification).toHaveBeenCalledOnce();
});
