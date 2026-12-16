import { expect, it, vi } from 'vitest';
import { deliverOneOperatorStatus, operatorStatusReference, pairedPeer } from './support-chat-bale-operator-status';
import { parseBaleUpdate } from './support-chat-bale-http';
import { BaleThrottled } from './support-chat-bale-throttle';
import type { PrismaService } from '../../database/prisma.service';
import type { BaleOperator } from './support-chat-bale.adapter';

const operators = [{ senderId: '17', chatId: '18' }, { senderId: '27', chatId: '28' }] as const;
const reference = '123e4567-e89b-42d3-a456-426614174000';
const claim = { sourceMessageId: 'source', recipientChatId: '28', reference, reply: 'راهنمای نصب لولا' };
const fixture = (...claims: (typeof claim)[][]) => {
  const write = vi.fn().mockResolvedValue(1);
  const read = vi.fn();
  claims.forEach(rows => read.mockResolvedValueOnce(rows));
  return { write, prisma: { $executeRaw: write, $transaction: async (cb: (tx: object) => unknown) =>
    cb({ $queryRaw: read, $executeRaw: write }) } as unknown as PrismaService };
};

it('binds only the two exact private identities and copies safely to the other account', async () => {
  expect(pairedPeer(operators, operators[0])).toBe(operators[1]);
  expect(pairedPeer(operators, { ...operators[0], chatId: '28' })).toBe(null);
  expect(pairedPeer([operators[0], { ...operators[1], chatId: '18' }], operators[0])).toBe(null);
  const { prisma } = fixture([claim], [{ ...claim, reply: 'رمز کارت آزمایشی' }], []);
  const send = vi.fn().mockResolvedValue('32');
  expect(await deliverOneOperatorStatus(prisma, operators, send)).toBe('delivered');
  expect(await deliverOneOperatorStatus(prisma, operators, send)).toBe('delivered');
  expect(await deliverOneOperatorStatus(prisma, operators, send)).toBe('empty');
  expect(send.mock.calls.map(([p]) => p.chatId)).toEqual(['28', '28']);
  expect(send.mock.calls[0][0].text).toContain('راهنمای نصب لولا');
  expect(send.mock.calls[1][0].text).not.toContain('رمز');
  expect(operatorStatusReference(send.mock.calls[0][0].text)).toBe(true);
  expect(operatorStatusReference(send.mock.calls[1][0].text)).toBe(true);
  const chat = { id: 28, type: 'private' };
  const makeReply = (text: string) => ({ update_id: 0, message: { from: { id: 27, is_bot: false }, chat,
    text: 'این پاسخ نباید ارسال شود', reply_to_message: { from: { id: 22, is_bot: true }, chat, message_id: 32, text } } });
  expect(parseBaleUpdate(makeReply(send.mock.calls[0][0].text), '22').reply).toBe(null);
  expect(parseBaleUpdate(makeReply('regular support notice'), '22').reply).not.toBe(null);
});

it('records uncertainty before returning a throttle and does not send the claim twice', async () => {
  const { write, prisma } = fixture([claim], []);
  const delay = new BaleThrottled(1000);
  const send = vi.fn().mockRejectedValue(delay);
  await expect(deliverOneOperatorStatus(prisma, operators, send)).rejects.toBe(delay);
  expect(write.mock.calls.at(-1)?.[1]).toBe('UNCERTAIN');
  expect(await deliverOneOperatorStatus(prisma, operators, send)).toBe('empty');
  expect(send).toHaveBeenCalledOnce();
});
