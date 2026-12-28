import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { BALE_TEXT_ROUTING_VERSION } from './support-chat-bale-text';
import { currentSupportMobile } from './support-chat-bale-contact';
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

it('creates an independent outbox record in the same transaction when the outbox is enabled', async () => {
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
  const existing = { ...message, baleTextRoutingVersion: BALE_TEXT_ROUTING_VERSION };
  const raw = vi.fn().mockResolvedValueOnce([{ id: 'thread-1' }]).mockResolvedValueOnce([existing]);
  const transaction = vi.fn(async callback => callback({ $executeRaw: write, $queryRaw: raw }));
  const controller = new SupportChatController({ $transaction: transaction } as unknown as PrismaService);
  await expect(controller.append(principal, input)).resolves.toEqual({ data: { message } });
  raw.mockResolvedValueOnce([{ id: 'thread-1' }]).mockResolvedValueOnce([existing]);
  await expect(controller.append(principal, { ...input, content: 'changed' })).rejects.toThrow('different message');
  expect(write).toHaveBeenCalledTimes(2);
});

it('rejects missing and spoofed pre-chat contacts before a message or notice can be created', async () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED', 'true');
  const write = vi.fn();
  const raw = vi.fn().mockResolvedValueOnce([{ id: 'thread-1' }])
    .mockResolvedValueOnce([{ isMobileVerified: true, mobile: '09120000000', mobileVerifiedAt: new Date(), status: 'ACTIVE', deletedAt: null, contactName: null, contactMobile: null }]);
  const controller = new SupportChatController({ $transaction: async (cb: (tx: object) => unknown) => cb({ $executeRaw: write, $queryRaw: raw }) } as unknown as PrismaService);
  await expect(controller.append(principal, input)).rejects.toThrow('Confirm');
  raw.mockResolvedValueOnce([{ id: 'thread-1' }])
    .mockResolvedValueOnce([{ isMobileVerified: true, mobile: '09120000000', mobileVerifiedAt: new Date(), status: 'ACTIVE', deletedAt: null, contactName: null, contactMobile: null }]);
  await expect(controller.append(principal, { ...input, contact: { name: 'مشتری آزمایشی', mobile: '09120000001' } })).rejects.toThrow('Confirm');
  expect(raw).toHaveBeenCalledTimes(4);
  expect(write).toHaveBeenCalledTimes(2); // initial transaction insert only, rolled back by PostgreSQL
});

it('does not trust an active status alone if a contact projection shows a deletion timestamp', () => {
  const snapshot = {
    status: 'ACTIVE', mobile: '+989000000001', contactMobile: '+989000000001', contactName: 'کاربر آزمایشی',
    isMobileVerified: true, mobileVerifiedAt: new Date(), deletedAt: null,
  };
  expect(currentSupportMobile(snapshot)).toBe(snapshot.mobile);
  // PostgreSQL's lifecycle CHECK excludes this combination. Guard it anyway
  // so an inconsistent projection cannot authorize contact intake.
  expect(currentSupportMobile({ ...snapshot, deletedAt: new Date() })).toBeNull();
});

it('projects private image readiness only with a current verified contact and the real commissioned panel verifier', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'support-image-readiness-'));
  const file = join(directory, 'panel.json');
  try {
    await writeFile(file, JSON.stringify({
      botUsername: 'Iraniyaragh_bot',
      verificationKeyHex: Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString('hex'),
      operators: [{ senderId: '11', chatId: '12' }, { senderId: '21', chatId: '22' }],
    }), { mode: 0o600 });
    for (const flag of ['SUPPORT_CHAT_IMAGE_ENABLED','SUPPORT_CHAT_ENABLED','SUPPORT_CHAT_LAUNCHER_COMMISSIONED',
      'SUPPORT_CHAT_CONTACT_REQUIRED','SUPPORT_CHAT_BALE_OUTBOX_ENABLED','SUPPORT_CHAT_BALE_PANEL_ENABLED','SUPPORT_CHAT_BALE_OPERATOR_COORDINATION']) vi.stubEnv(flag, 'true');
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PRODUCT_MEDIA_SCANNER_HOST', 'synthetic-not-used');
    vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_SECRET_FILE', file);
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_CUTOVER', new Date(Date.now() - 60000).toISOString());
    const contact = { mobile: '+989100000000', isMobileVerified: true, mobileVerifiedAt: new Date(),
      status: 'ACTIVE', deletedAt: null, contactName: 'مشتری آزمایشی', contactMobile: '+989100000000' };
    const message = { ...stored, id: 'synthetic-image', hasImage: true };
    const read = vi.fn().mockResolvedValueOnce([message]).mockResolvedValueOnce([contact])
      .mockResolvedValueOnce([message]).mockResolvedValueOnce([{ ...contact, contactMobile: '+989200000000' }])
      .mockResolvedValueOnce([message]).mockResolvedValueOnce([contact]);
    const controller = new SupportChatController({ $queryRaw: read } as unknown as PrismaService);
    const current = await controller.messages(principal);
    expect(current.data).toMatchObject({ imageUploadAvailable: true, messages: [message], contact: { required: false } });
    const stale = await controller.messages(principal);
    expect(stale.data).not.toHaveProperty('imageUploadAvailable');
    expect(stale.data.contact?.required).toBe(true);
    // The live verifier path can disappear (or become unreadable) between
    // requests. Existing chat stays available but image intake fails closed.
    vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_SECRET_FILE', join(directory, 'missing.json'));
    const unavailable = await controller.messages(principal);
    expect(unavailable.data).not.toHaveProperty('imageUploadAvailable');
    expect(unavailable.data.contact?.required).toBe(false);
    expect(unavailable.data.messages).toEqual([message]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
