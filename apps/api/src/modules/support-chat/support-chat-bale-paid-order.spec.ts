import { afterEach, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import { createBaleHttp } from './support-chat-bale-http';
import { paidOrderBaleCutover, paidOrderBaleParts, processOnePaidOrderBale } from './support-chat-bale-paid-order';
import { SupportChatBaleAdapter } from './support-chat-bale.adapter';
import { BaleThrottled } from './support-chat-bale-throttle';

const fixture = {
  number: 'fixture-1', shippingMethod: 'standard', shippingMethodTitle: 'ارسال نمونه',
  addressSnapshot: { recipient: 'گیرنده آزمایشی', mobile: '+989000000000', provinceCode: 'TEST', city: 'شهر نمونه',
    address: 'نشانی ساختگی\n#عنوان_جعلی [link](https://example.invalid)', postalCode: '0000000000', privateNote: 'DO_NOT_FORWARD' },
  subtotal: 100n, shipping: 10n, discount: 0n, grandTotal: 110n,
  items: [{ sku: 'SKU-01', productTitle: 'کالا', variantTitle: 'variant', quantity: 2, unitPrice: 50n, total: 100n }],
};
const approval = {
  NODE_ENV: 'production', SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED: 'true', SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED: 'true',
  SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER: '2026-12-16T00:00:00.000Z',
};
const operators = [{ senderId: '10', chatId: '11' }, { senderId: '20', chatId: '22' }] as const;
afterEach(() => vi.unstubAllEnvs());

it('requires explicit production transfer and disclosure approval with a valid effective cutover', () => {
  const now = Date.parse('2026-12-16T01:00:00.000Z');
  expect(paidOrderBaleCutover(approval, now)?.toISOString()).toBe(approval.SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER);
  for (const key of Object.keys(approval)) expect(paidOrderBaleCutover({ ...approval, [key]: '' }, now)).toBeNull();
  expect(paidOrderBaleCutover(approval, now - 7_200_000)).toBeNull();
});

it('formats an immutable delivery snapshot and whole amounts without accepting injected sections, links or notes', () => {
  const text = paidOrderBaleParts(fixture)?.join('\n') ?? '';
  expect(text).toContain('#سفارش_پرداخت_شده #ارسال');
  expect(text).toContain('بخش 1/1');
  expect(text).toContain('کدپستی: 0000000000');
  expect(text).toContain('۱۱ تومان');
  expect(text).toContain('fixture-1');
  expect(text).toContain('SKU-01');
  expect(text).toContain('+989000000000');
  const exactRial = paidOrderBaleParts({ ...fixture, grandTotal: 111n })?.join('\n');
  expect(exactRial).toContain('۱۱۱ ریال');
  expect(text).toContain('variant');
  expect(text).toContain('تعداد: 2');
  expect(text).not.toMatch(/DO_NOT_FORWARD|#عنوان_جعلی|https:\/\/example/);
  expect(text).not.toContain('\n＃عنوان');
  const pickup = paidOrderBaleParts({ ...fixture, shippingMethod: 'PICKUP' })?.join('\n') ?? '';
  expect(pickup).toContain('#تحویل_حضوری');
  expect(pickup).not.toMatch(/نشانی ساختگی|کدپستی/);
});

it('bounds all numbered parts without truncating large orders or splitting Unicode surrogate pairs', () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ ...fixture.items[0], productTitle: '🧰'.repeat(60) + ' نشانگر' + (i + 1) }));
  const parts = paidOrderBaleParts({ ...fixture, items })!;
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every(part => part.length <= 3900 && !/[\uD800-\uDFFF]/u.test(part))).toBe(true);
  for (const [i, part] of parts.entries()) expect(part).toContain('بخش ' + (i + 1) + '/' + parts.length);
  const payload = parts.map(part => part.split('\n').slice(3).join('\n')).join('');
  for (let n = 1; n <= 60; n++) expect(payload).toContain('نشانگر' + n);
  for (const part of parts.slice(1)) expect(part.split('\n')[3]).toMatch(/^\d+٫ /);
  const oversized = paidOrderBaleParts({ ...fixture,
    items: [{ ...fixture.items[0], productTitle: '🧰'.repeat(2500) + ' پایان' }] })!;
  expect(oversized.length).toBeGreaterThan(1);
  expect(oversized.every(part => part.length <= 3900 && !/[\uD800-\uDFFF]/u.test(part))).toBe(true);
  expect(oversized.at(-1)).toContain('پایان');
});

it('uses only paired private recipients and retains the support-message text wall', async () => {
  for (const [key, value] of Object.entries(approval)) vi.stubEnv(key, value);
  for (const flag of ['SUPPORT_CHAT_ENABLED', 'SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'SUPPORT_CHAT_BALE_POLLING_ENABLED']) vi.stubEnv(flag, 'true');
  const http = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, result: { chat: { id: 11, type: 'private' }, message_id: 21 } }) });
  const api = createBaleHttp('TEST:NOT_REAL', http, { productionThrottle: true, paidOrderChats: ['11', '22'] });
  const [text] = paidOrderBaleParts(fixture)!;
  await expect(api.sendNotification({ chatId: '11', text })).rejects.toThrow();
  await expect(api.sendPaidOrderNotification({ chatId: '31', text })).rejects.toThrow();
  vi.stubEnv('SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED', 'false');
  await expect(api.sendPaidOrderNotification({ chatId: '11', text })).rejects.toThrow();
  expect(http).not.toHaveBeenCalled();
  vi.stubEnv('SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED', 'true');
  await expect(api.sendPaidOrderNotification({ chatId: '11', text })).resolves.toBe('21');
  expect(http).toHaveBeenCalledOnce();
});

it('compares UTC cutovers and freshness to stored timestamps without changing indexed columns', async () => {
  const cutoff = new Date('2026-12-16T00:00:00.000Z');
  const query = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const statement = sql.join('?');
    expect(statement.match(/::timestamptz AT TIME ZONE 'UTC'/gu)).toHaveLength(3);
    for (const column of ['e."createdAt"', 'v."createdAt"', 'o."createdAt"']) {
      expect(statement).toContain(column + " >= (?::timestamptz AT TIME ZONE 'UTC')");
    }
    expect(statement).toContain('d."ownerTestScope" IS NOT DISTINCT FROM ?::text');
    expect(values).toEqual([expect.any(Date), expect.any(Date), cutoff, null, expect.objectContaining({ values: [] })]);
    return [];
  });
  const prisma = { $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({ $queryRaw: query }) } as unknown as PrismaService;
  const send = vi.fn();
  await expect(processOnePaidOrderBale({ prisma, operators, cutover: cutoff, send,
    signal: new AbortController().signal })).resolves.toBe('idle');
  expect(query).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('claims before sending one part and never replays an uncertain attempt', async () => {
  const events: string[] = [];
  const query = vi.fn().mockResolvedValueOnce([{ id: 'opaque-order-1', nextPart: null, digest: null }]).mockResolvedValueOnce([]);
  const claim = vi.fn(async (_sql: TemplateStringsArray, ...values: unknown[]) => {
    events.push('claim');
    expect(values).not.toContain(fixture.addressSnapshot.address);
    expect(values).not.toContain(fixture.addressSnapshot.mobile);
    return 1;
  });
  const transaction = vi.fn(async work => { const result = await work({ $queryRaw: query, $executeRaw: claim,
    order: { findUnique: async () => fixture } }); events.push('commit'); return result; });
  const finish = vi.fn(async (_sql: TemplateStringsArray, state: string) => { expect(state).toBe('UNCERTAIN'); events.push('uncertain'); return 1; });
  const prisma = { $transaction: transaction, $executeRaw: finish } as unknown as PrismaService;
  const throttle = new BaleThrottled(60_000);
  const send = vi.fn(async (part: { chatId: string; text: string }) => {
    expect(part.chatId).toBe('11'); events.push('send'); throw throttle;
  });
  const options = { prisma, operators, cutover: new Date(), send, signal: new AbortController().signal };
  await expect(processOnePaidOrderBale(options)).rejects.toBe(throttle);
  expect(events).toEqual(['claim', 'commit', 'send', 'uncertain']);
  await expect(processOnePaidOrderBale(options)).resolves.toBe('idle');
  expect(send).toHaveBeenCalledOnce();
});


it('does not post a paid-order reply even while both support and order-notice gates are enabled', async () => {
  for (const [key, value] of Object.entries(approval)) vi.stubEnv(key, value);
  vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
  vi.stubEnv('SUPPORT_CHAT_BALE_OUTBOX_ENABLED', 'true');
  const realSupportId = '401', paidNoticeId = '402';
  const query = vi.fn(async (...args: [unknown, string, string, string]) =>
    args[3] === realSupportId ? [{ conversationId: 'fixture-support-thread' }] : []);
  const write = vi.fn().mockResolvedValue(1);
  const prisma = { $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({ $queryRaw: query, $executeRaw: write }) } as unknown as PrismaService;
  const adapter = new SupportChatBaleAdapter(prisma, operators[0], { sendNotification: vi.fn() });
  const reply = { ...operators[0], chatType: 'private', eventId: '510', text: 'پاسخ آزمایشی' };
  expect(paidOrderBaleCutover(approval)).not.toBeNull();
  expect(await adapter.acceptAuthenticatedReply({ ...reply, replyToProviderMessageId: paidNoticeId })).toBe('unmapped');
  expect(write).not.toHaveBeenCalled();
  expect(await adapter.acceptAuthenticatedReply({ ...reply, eventId: '511', replyToProviderMessageId: realSupportId })).toBe('posted');
  expect(write).toHaveBeenCalledTimes(2);
});
