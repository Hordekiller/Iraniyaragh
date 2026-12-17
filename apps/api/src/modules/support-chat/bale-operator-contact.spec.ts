import { randomUUID } from 'node:crypto';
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
    .mockResolvedValueOnce([{ verified: true, mobile: contact.mobile, registered: false }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ count: 0n }]).mockResolvedValueOnce([stored])
    .mockResolvedValueOnce([{ id: randomUUID(), reference: id, body: message.content,
      contactName: contact.name, contactMobile: contact.mobile }]);
  const write = vi.fn().mockResolvedValue(1);
  const db = { $transaction: async (cb: (tx: object) => unknown) => cb({ $executeRaw: write, $queryRaw: read }),
    $executeRaw: write } as unknown as PrismaService;
  const controller = new SupportChatController(db);
  const principal = { userId: 'test-only' } as AuthPrincipalContext;
  await expect(controller.append(principal, { ...message, contact })).resolves.toEqual({ data: { message: stored } });
  expect(read.mock.calls[4].at(-1)).toBeNull(); // no routing marker, even if a future worker enables delivery
  const sendNotification = vi.fn().mockResolvedValue('100');
  const adapter = new SupportChatBaleAdapter(db, { senderId: '101', chatId: '102' }, { sendNotification }, baleTextCutover());
  expect(await adapter.deliverOne()).toBe('delivered');
  expect(sendNotification).toHaveBeenCalledWith({ chatId: '102', text: genericSupportNotice(id) });
});
