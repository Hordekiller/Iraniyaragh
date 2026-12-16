import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import { createBaleHttp, parseBaleUpdate, pollBaleOnce } from './support-chat-bale-http';
import { BaleThrottled, parseBaleRetryAfter } from './support-chat-bale-throttle';
import { productionSupportNotice } from './support-chat-bale-text';
const token = 'TEST:FICTITIOUS';
const bot = { id: 11, is_bot: true };
const chat = { id: 22, type: 'private' };
const sample = { update_id: 0, message: { from: { id: 33, is_bot: false }, chat, text: 'پاسخ', reply_to_message: { from: bot, chat, message_id: 44 } } };
const enable = () => {
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_POLLING_ENABLED', 'true');
};
afterEach(() => vi.unstubAllEnvs());

it('never calls HTTP when disabled and only uses official HTTPS paths and controlled JSON', async () => {
  enable();
  vi.stubEnv('SUPPORT_CHAT_BALE_POLLING_ENABLED', '');
  const http = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, result: [] }) });
  const api = createBaleHttp(token, http);
  await expect(api.poll(0)).rejects.toThrow('disabled');
  expect(http).not.toHaveBeenCalled();
  enable();
  await expect(api.poll(0)).resolves.toEqual([]);
  expect(http.mock.calls[0][0]).toBe('https://tapi.bale.ai/botTEST:FICTITIOUS/getUpdates');
  expect(http.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'error', body: '{"offset":0,"timeout":12,"limit":25}' });
});

it('redacts network errors and refuses outbound text other than the fixed notification', async () => {
  enable();
  const http = vi.fn().mockRejectedValue(new Error('private credential ' + token));
  const api = createBaleHttp(token, http);
  await expect(api.sendNotification({ chatId: '22', text: 'private customer message' })).rejects.toThrow('Invalid outbound');
  expect(http).not.toHaveBeenCalled();
  await expect(api.poll(0)).rejects.toThrow(/^Bale API request did not complete successfully[.]$/);
});

it('accepts event zero and requires an exact bot-authored private reply object', () => {
  expect(parseBaleUpdate(sample, '11').reply).toMatchObject({ eventId: '0', senderId: '33', chatId: '22', replyToProviderMessageId: '44' });
  expect(parseBaleUpdate(sample, '99').reply).toBeNull();
  expect(parseBaleUpdate({ ...sample, message: { ...sample.message, forward_date: 123 } }, '11').reply).toBeNull();
  expect(parseBaleUpdate({ update_id: 0, edited_message: sample.message }, '11').reply).toBeNull();
  expect(() => parseBaleUpdate({ ...sample, update_id: -1 }, '11')).toThrow('Invalid Bale event ID');
});

it('skips competing pollers and advances durable offset only after committed replies', async () => {
  enable();
  const poll = vi.fn().mockResolvedValue([{ ...sample, update_id: 1 }, sample]);
  const accept = vi.fn().mockResolvedValueOnce('posted').mockResolvedValueOnce('unmapped');
  const query = vi.fn().mockResolvedValueOnce([{ acquired: false }]).mockResolvedValueOnce([{ acquired: true }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ quarantinedAt: null }]);
  const execute = vi.fn();
  const prisma = { $transaction: vi.fn(async callback => callback({ $queryRaw: query, $executeRaw: execute })) } as unknown as PrismaService;
  const opts = { prisma, expectedBotId: '11', poll, accept };
  expect(await pollBaleOnce(opts)).toBe('busy');
  expect(poll).not.toHaveBeenCalled();
  expect(await pollBaleOnce(opts)).toBe('waiting-for-map');
  expect(poll).toHaveBeenCalledWith(0);
  expect(accept.mock.calls.map(args => args[0].eventId)).toEqual(['0', '1']);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute.mock.calls[1].slice(1)).toEqual(['11', 1n]);
});

it('reads only a production 429 cooldown header, never the body or token', async () => {
  enable();
  const json = vi.fn().mockRejectedValue(new Error('private provider response'));
  const cancel = vi.fn().mockResolvedValue(undefined);
  const http = vi.fn().mockResolvedValue({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '61' }), json, body: { cancel } });
  await expect(createBaleHttp(token, http, { productionThrottle: true }).poll(0))
    .rejects.toEqual(new BaleThrottled(61_000));
  expect(json).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
  await expect(createBaleHttp(token, http).poll(0)).rejects.toThrow(/^Bale API request did not complete successfully[.]$/);
});

it('parses only valid provider seconds or HTTP date hints', () => {
  const now = Date.parse('Wed, 21 Oct 2015 07:27:00 GMT');
  expect(parseBaleRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT', now)).toBe(60_000);
  expect(parseBaleRetryAfter('Wed, 21 Oct 2015 07:26:00 GMT', now)).toBe(0);
  expect(parseBaleRetryAfter(' 12 ', now)).toBe(12_000);
  for (const value of [null, '', '-1', '1.5', '12, 14', 'bad', '9999999999999999', 'Wed, 30 Feb 2015 07:28:00 GMT']) {
    expect(parseBaleRetryAfter(value, now)).toBeNull();
  }
});

it('allows opted-in support text only at the two configured production private destinations', async () => {
  enable();
  const text = productionSupportNotice('123e4567-e89b-42d3-a456-426614174000', 'راهنمای نصب لولا');
  const http = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    ok: true, result: { chat: { id: 22, type: 'private' }, message_id: 44 },
  }) });
  await expect(createBaleHttp(token, http).sendNotification({ chatId: '22', text })).rejects.toThrow('Invalid outbound');
  const api = createBaleHttp(token, http, { productionThrottle: true, supportTextRecipients: ['22', '23'] });
  for (const chatId of ['99', '-24']) await expect(api.sendNotification({ chatId, text })).rejects.toThrow('Invalid outbound');
  await expect(api.sendNotification({ chatId: '22', text: text + '\n#سفارش_پرداخت_شده' })).rejects.toThrow('Invalid outbound');
  expect(http).not.toHaveBeenCalled();
  await expect(api.sendNotification({ chatId: '22', text })).resolves.toBe('44');
  expect(JSON.parse(http.mock.calls[0][1].body)).toEqual({ chat_id: '22', text });
});
