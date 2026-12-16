import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { BALE_TEXT_CONSENT } from './support-chat-bale-text';
import { SupportChatController } from './support-chat.controller';
import { parseSupportChatMessage } from './support-chat-message';

const principal = { userId: 'owner-customer-1' } as AuthPrincipalContext;
const input = { clientKey: 'message_1234567890', content: 'سلام' };
const stored = { id: 'm1', sender: 'CUSTOMER', content: input.content };

afterEach(() => vi.unstubAllEnvs());

it('enforces explicit text-only input and does not accept supplied identities', () => {
  expect(parseSupportChatMessage(input)).toEqual(input);
  for (const body of [null, [], { ...input, ownerId: 'other' }, { ...input, content: ' ' }, { ...input, content: 'a'.repeat(2001) }]) {
    expect(() => parseSupportChatMessage(body)).toThrow();
  }
});

it('does not access data when disabled', async () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'false');
  const read = vi.fn();
  const transaction = vi.fn();
  const controller = new SupportChatController({ $queryRaw: read, $transaction: transaction } as unknown as PrismaService);
  await expect(controller.messages(principal)).rejects.toMatchObject({ status: 404 });
  // A stale browser must not enqueue new messages after intake is switched off.
  await expect(controller.append(principal, input)).rejects.toMatchObject({ status: 404 });
  expect(read).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
});

it('creates an independent outbox record in the same transaction only when opted in', async () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  const write = vi.fn();
  const raw = vi.fn().mockResolvedValueOnce([{ id: 'thread-1' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 0n }]).mockResolvedValueOnce([stored]);
  const transaction = vi.fn(async callback => callback({ $executeRaw: write, $queryRaw: raw }));
  const controller = new SupportChatController({ $transaction: transaction } as unknown as PrismaService);
  await expect(controller.append(principal, input)).resolves.toEqual({ data: { message: stored } });
  expect(raw.mock.calls[0][1]).toEqual(principal.userId);
  expect(write.mock.calls[1][2]).toEqual(stored.id);
  expect(transaction).toHaveBeenCalledTimes(1);
});

it('replays identical submissions without creating a second notice and rejects changed text', async () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  const write = vi.fn();
  const message = { ...stored, createdAt: new Date('2026-01-01T00:00:00Z') };
  const existing = { ...message, baleTextConsent: BALE_TEXT_CONSENT };
  const raw = vi.fn().mockResolvedValueOnce([{ id: 'thread-1' }]).mockResolvedValueOnce([existing]);
  const transaction = vi.fn(async callback => callback({ $executeRaw: write, $queryRaw: raw }));
  const controller = new SupportChatController({ $transaction: transaction } as unknown as PrismaService);
  await expect(controller.append(principal, input)).resolves.toEqual({ data: { message } });
  raw.mockResolvedValueOnce([{ id: 'thread-1' }]).mockResolvedValueOnce([existing]);
  await expect(controller.append(principal, { ...input, content: 'changed' })).rejects.toThrow('different message');
  expect(write).toHaveBeenCalledTimes(2);
});
