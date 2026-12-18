import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { SupportChatController } from './support-chat.controller';
import { SupportChatBaleAdapter } from './support-chat-bale.adapter';
import { baleTextCutover, genericSupportNotice } from './support-chat-bale-text';
import { paidOrderBaleCutover } from './support-chat-bale-paid-order';

afterEach(() => vi.unstubAllEnvs());

it('accepts verified panel contacts while the bot still receives only the opaque notice', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  for (const key of ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_CONTACT_REQUIRED',
    'SUPPORT_CHAT_BALE_OPERATOR_COORDINATION', 'SUPPORT_CHAT_BALE_PANEL_ENABLED']) vi.stubEnv(key, 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING', 'false');
  vi.stubEnv('SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED', 'false');
  expect(baleTextCutover()).toBeNull();
  expect(paidOrderBaleCutover(process.env)).toBeNull();
  const id = randomUUID();
  const contact = { name: 'مشتری آزمایشی', mobile: '09120000000' };
  const message = { clientKey: 'fixture_message_01', content: 'متن خصوصی آزمایشی' };
  const stored = { id: randomUUID(), sender: 'CUSTOMER', content: message.content };
  const read = vi.fn().mockResolvedValueOnce([{ id }])
    .mockResolvedValueOnce([{ isMobileVerified: true, mobile: contact.mobile, status: 'ACTIVE',
      mobileVerifiedAt: new Date(), deletedAt: null, contactName: null, contactMobile: null }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 0n }]).mockResolvedValueOnce([stored])
    .mockResolvedValueOnce([{ id: randomUUID(), reference: id, body: message.content,
      contactName: contact.name, contactMobile: contact.mobile }]);
  const write = vi.fn().mockResolvedValue(1);
  const db = { $transaction: async (cb: (tx: object) => unknown) => cb({ $executeRaw: write, $queryRaw: read }),
    $executeRaw: write } as unknown as PrismaService;
  const controller = new SupportChatController(db);
  const principal = { userId: 'test-only' } as AuthPrincipalContext;
  await expect(controller.append(principal, { ...message, contact })).resolves.toEqual({ data: { message: stored } });
  const create = read.mock.calls[4];
  expect(String(create[0])).toContain('baleTextRoutingVersion');
  // No broad marker or panel generation when forwarding is off and the
  // otherwise-requested panel has no commissioned config.
  expect(create.slice(-2)).toEqual([Prisma.sql`NULL::text`, Prisma.sql`NULL::text`]);
  const sendNotification = vi.fn().mockResolvedValue('100');
  const adapter = new SupportChatBaleAdapter(db, { senderId: '101', chatId: '102' }, { sendNotification }, baleTextCutover());
  expect(await adapter.deliverOne()).toBe('delivered');
  expect(sendNotification).toHaveBeenCalledWith({ chatId: '102', text: genericSupportNotice(id) });
});


const ownerId = 'synthetic_owner_key';
const currentMobile = '+989000000001';
const otherMobile = '+989000000002';

function fixtureRead(userId: string, snapshot?: Record<string, unknown>) {
  const read = vi.fn().mockResolvedValueOnce([]);
  if (snapshot) read.mockResolvedValueOnce([snapshot]);
  const controller = new SupportChatController({ $queryRaw: read } as unknown as PrismaService);
  return { read, result: controller.messages({ userId } as AuthPrincipalContext) };
}

function fixtureOwnerWindow(expiresAt: Date) {
  vi.stubEnv('NODE_ENV', 'production');
  for (const key of ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_CONTACT_REQUIRED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED',
    'SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'SUPPORT_CHAT_BALE_OWNER_TEST_DISCLOSURE_APPROVED']) vi.stubEnv(key, 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID', ownerId);
  vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT', new Date(Date.now() - 60_000).toISOString());
  vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT', expiresAt.toISOString());
}

it.each([
  { status: 'matched', mobile: currentMobile, contactMobile: currentMobile, isMobileVerified: true, required: false },
  { status: 'stale', mobile: currentMobile, contactMobile: otherMobile, isMobileVerified: true, required: true },
  { status: 'unverified', mobile: null, contactMobile: null, isMobileVerified: false, required: true },
])('requires ordinary confirmation according to the current account mobile: $status', async row => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
  const { read, result } = fixtureRead('synthetic_ordinary_key', { ...row, status: 'ACTIVE', mobileVerifiedAt: row.mobile ? new Date() : null, deletedAt: null, contactName: 'مشتری آزمایشی' });
  await expect(result).resolves.toEqual({ data: { messages: [],
    contact: { required: row.required, verifiedMobile: row.mobile } } });
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([
  { status: 'ACTIVE', verifiedAt: new Date(), stored: '09000000001', required: false },
  { status: 'ACTIVE', verifiedAt: new Date(), stored: otherMobile, required: true },
  { status: 'ACTIVE', verifiedAt: null, stored: currentMobile, required: true },
  { status: 'DISABLED', verifiedAt: new Date(), stored: currentMobile, required: true },
])('keeps strict, normalized owner registration with current verification: $status/$stored/$required', async row => {
  fixtureOwnerWindow(new Date(Date.now() + 60_000));
  const { result } = fixtureRead(ownerId, {
    mobile: currentMobile, contactName: 'مشتری آزمایشی', contactMobile: row.stored,
    isMobileVerified: true, mobileVerifiedAt: row.verifiedAt, status: row.status,
  });
  const verifiedMobile = row.status === 'ACTIVE' && row.verifiedAt ? currentMobile : null;
  await expect(result).resolves.toEqual({ data: { messages: [],
    contact: { required: row.required, verifiedMobile } } });
});

it('does not query or expose contact with flags off, for a different customer, or after the owner window expires', async () => {
  const check = async (id: string) => {
    const { read, result } = fixtureRead(id);
    await expect(result).resolves.toEqual({ data: { messages: [] } });
    expect(read).toHaveBeenCalledTimes(1);
  };
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_CONTACT_REQUIRED', 'false');
  vi.stubEnv('SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED', 'false');
  await check(ownerId);
  fixtureOwnerWindow(new Date(Date.now() + 60_000));
  await check('synthetic_ordinary_key');
  fixtureOwnerWindow(new Date(Date.now() - 1_000));
  await check(ownerId);
});
