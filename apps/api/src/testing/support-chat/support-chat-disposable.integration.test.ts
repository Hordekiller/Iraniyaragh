import { afterAll, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import type { AuthPrincipalContext } from '../../modules/auth/auth-principal.service';
import { SupportChatController } from '../../modules/support-chat/support-chat.controller';
import { SupportChatStaffController } from '../../modules/support-chat/support-chat-staff.controller';
import { pollBaleOnce } from '../../modules/support-chat/support-chat-bale-http';
import { genericSupportNotice, BALE_TEXT_CONSENT } from '../../modules/support-chat/support-chat-bale-text';
import { acceptBaleOperatorReply, expandOneBaleNotice, SupportChatBaleAdapter, type BaleOperator } from '../../modules/support-chat/support-chat-bale.adapter';

const db = process.env.SUPPORT_CHAT_DISPOSABLE_SOCKET;
const testScope = Boolean(db && /^\/tmp\/iy-support-chat-test\.[A-Za-z0-9]+$/.test(db));
let prisma: PrismaService | undefined;
afterAll(async () => { vi.unstubAllEnvs(); await prisma?.$disconnect(); });

it.skipIf(!testScope)('isolates two customer conversations and records staff and reverse-order fake Bale replies on real PostgreSQL', async () => {
  const datasourceUrl = process.env.DATABASE_URL;
  const expected = 'postgresql://postgres@localhost:5432/iy_support_disposable?host=' + encodeURIComponent(db!);
  expect(datasourceUrl).toEqual(expected);
  prisma = new PrismaService({ datasourceUrl });
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_ENABLED', 'false');
  vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS', 'staff-allowed,staff-second');

  const customer = new SupportChatController(prisma);
  const staff = new SupportChatStaffController(prisma);
  const a = { userId: 'customer-a' } as AuthPrincipalContext;
  const b = { userId: 'customer-b' } as AuthPrincipalContext;
  const allowedStaff = { userId: 'staff-allowed' } as AuthPrincipalContext;
  const [aWrite, bWrite] = await Promise.all([
    customer.append(a, { clientKey: 'same_client_key_a', content: 'سؤال الف' }),
    customer.append(b, { clientKey: 'same_client_key_b', content: 'سؤال ب' }),
  ]);
  expect((await customer.append(a, { clientKey: 'same_client_key_a', content: 'سؤال الف' })).data.message.id).toBe(aWrite.data.message.id);
  const matches = await prisma.$queryRaw<{ id: string; ownerId: string }[]>`SELECT "id", "ownerId" FROM "SupportConversation"`;
  const aId = matches.find(row => row.ownerId === a.userId)!.id;
  const bId = matches.find(row => row.ownerId === b.userId)!.id;
  const secondStaff = { userId: 'staff-second' } as AuthPrincipalContext;
  expect((await staff.queue(allowedStaff)).data.threads).toHaveLength(2);
  expect((await staff.queue(secondStaff)).data.threads).toHaveLength(2);
  expect((await staff.messages(secondStaff, bId)).data.messages).toMatchObject([{ content: 'سؤال ب' }]);
  await expect(staff.queue({ userId: 'staff-other' } as AuthPrincipalContext)).rejects.toThrow('Not Found');
  expect((await staff.messages(allowedStaff, aId)).data.messages).toMatchObject([{ content: 'سؤال الف' }]);
  await staff.reply(allowedStaff, aId, { clientKey: 'staff_reply_key_a', content: 'پاسخ دستی الف' });

  const fake = { sendNotification: vi.fn().mockResolvedValueOnce('100').mockResolvedValueOnce('200')
    .mockResolvedValueOnce('200').mockResolvedValueOnce('100') };
  const ops: [BaleOperator, BaleOperator] = [{ senderId: '17', chatId: '18' }, { senderId: '27', chatId: '28' }];
  const adapters = ops.map(op => new SupportChatBaleAdapter(prisma!, op, fake));
  expect(await expandOneBaleNotice(prisma, ops)).toBe('expanded');
  expect(await expandOneBaleNotice(prisma, ops)).toBe('expanded');
  expect(await expandOneBaleNotice(prisma, ops)).toBe('empty');
  for (let i = 0; i < 2; i++) {
    for (const adapter of adapters) expect(await adapter.deliverOne()).toBe('delivered');
  }
  expect(await adapters[0].deliverOne()).toBe('empty');
  expect(fake.sendNotification.mock.calls.map(([notice]) => notice.text).sort()).toEqual(
    [aId, aId, bId, bId].map(genericSupportNotice).sort());
  expect(fake.sendNotification.mock.calls.map(([notice]) => notice.chatId)).toEqual(['18','28','18','28']);
  const routed = await prisma.$queryRaw<{ sourceMessageId: string; providerMessageId: string }[]>`
    SELECT "sourceMessageId", "providerMessageId" FROM "SupportChatNotice"
    WHERE "kind" = 'RECIPIENT' AND "operatorChatId" = '18'`;
  const aProvider = routed.find(row => row.sourceMessageId === aWrite.data.message.id)!.providerMessageId;
  const bProvider = routed.find(row => row.sourceMessageId === bWrite.data.message.id)!.providerMessageId;
  const identity = { senderId: '17', chatId: '18', chatType: 'private' };
  const replyB = { ...identity, eventId: '0', replyToProviderMessageId: bProvider, text: 'پاسخ ب' };
  expect(await acceptBaleOperatorReply(adapters, { ...replyB, senderId: '27' })).toBe('ignored');
  expect(await acceptBaleOperatorReply(adapters, replyB)).toBe('posted');
  expect(await acceptBaleOperatorReply(adapters, { ...identity, eventId: '1', replyToProviderMessageId: aProvider, text: 'پاسخ الف' })).toBe('posted');
  expect(await acceptBaleOperatorReply(adapters, replyB)).toBe('duplicate');
  expect((await customer.messages(a)).data.messages.map(row => row.content)).toEqual(['سؤال الف', 'پاسخ دستی الف', 'پاسخ الف']);
  expect((await customer.messages(b)).data.messages.map(row => row.content)).toEqual(['سؤال ب', 'پاسخ ب']);
  // Same provider message IDs are valid in different private chats and map
  // to opposite website threads because the delivery cursors are per recipient.
  const secondRecipient = { senderId: '27', chatId: '28', chatType: 'private' };
  const sharedId = aProvider;
  const fromSecond = { ...secondRecipient, eventId: '2', replyToProviderMessageId: sharedId, text: 'پاسخ اپراتور دوم به گفتگو ب' };
  expect(await acceptBaleOperatorReply(adapters, fromSecond)).toBe('posted');
  expect(await acceptBaleOperatorReply(adapters, fromSecond)).toBe('duplicate');
  expect((await customer.messages(b)).data.messages.at(-1)?.content).toBe(fromSecond.text);
  expect((await customer.messages(a)).data.messages.some(message => message.content === fromSecond.text)).toBe(false);
  vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_POLLING_ENABLED', 'true');
  const safeBody = 'برای انتخاب لولا راهنمایی می‌خواهم.';
  const privateBody = 'کد تایید آزمایشی ۱۲۳۴۵';
  await customer.append(a, { clientKey: 'opt_in_msg_key_ab', content: safeBody, baleTextConsent: BALE_TEXT_CONSENT });
  await customer.append(b, { clientKey: 'sensitive_msg_key', content: privateBody, baleTextConsent: BALE_TEXT_CONSENT });
  fake.sendNotification.mockResolvedValueOnce('300').mockResolvedValueOnce('300')
    .mockResolvedValueOnce('400').mockResolvedValueOnce('400');
  expect(await expandOneBaleNotice(prisma, ops)).toBe('expanded');
  expect(await expandOneBaleNotice(prisma, ops)).toBe('expanded');
  for (let i = 0; i < 2; i++) {
    for (const adapter of adapters) expect(await adapter.deliverOne()).toBe('delivered');
  }
  expect(fake.sendNotification.mock.calls.slice(4).map(([row]) => row.text).sort()).toEqual(
    [aId, aId, bId, bId].map(genericSupportNotice).sort());
  expect(fake.sendNotification.mock.calls.map(([row]) => row.chatId)).toEqual(['18','28','18','28','18','28','18','28']);
  const chat = { id: 18, type: 'private' };
  const makeUpdate = (id: number, replyTo: number, text: string) => ({
    update_id: id, message: { from: { id: 17, is_bot: false }, chat, text,
      reply_to_message: { from: { id: 22, is_bot: true }, chat, message_id: replyTo } },
  });
  const undeliverable = makeUpdate(10, 999, 'پیام نگاشت نشده آزمایشی');
  const later = makeUpdate(11, Number(aProvider), 'پیام بعدی معتبر');
  const poll = vi.fn().mockResolvedValue([undeliverable, later]);
  const options = { prisma, expectedBotId: '22', poll, accept: (reply: Parameters<typeof acceptBaleOperatorReply>[1]) => acceptBaleOperatorReply(adapters, reply) };
  expect(await pollBaleOnce(options)).toBe('waiting-for-map');
  expect(await pollBaleOnce(options)).toBe('waiting-for-map');
  expect(await pollBaleOnce(options)).toBe('processed');
  expect(poll.mock.calls.map(([offset]) => offset)).toEqual([0, 0, 0]);
  const audit = (await staff.deliveryAudit(allowedStaff)).data.entries;
  expect(audit).toMatchObject([{ eventId: '10', noticeId: '999', attempts: 3, quarantinedAt: expect.any(Date) }]);
  expect(JSON.stringify(audit)).not.toContain('پیام نگاشت نشده آزمایشی');
  expect((await customer.messages(a)).data.messages.at(-1)?.content).toBe('پیام بعدی معتبر');
  await pollBaleOnce(options);
  expect(poll.mock.calls.at(-1)?.[0]).toBe(12);
});
