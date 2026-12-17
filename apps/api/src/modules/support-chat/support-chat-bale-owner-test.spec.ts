import { afterEach, describe, expect, it, vi } from 'vitest';
import { baleOwnerOrder, baleOwnerWindow, ownerWindowActive, ownerWindowFor } from './support-chat-bale-owner-test';
import { baleTextCutover, productionSupportNotice } from './support-chat-bale-text';
import { createBaleHttp } from './support-chat-bale-http';
import { paidOrderBaleCutover, processOnePaidOrderBale } from './support-chat-bale-paid-order';
import type { PrismaService } from '../../database/prisma.service';

const start = new Date('2026-12-17T00:00:00.000Z');
const end = new Date('2026-12-17T00:15:00.000Z');
const owner = 'synthetic-owner-one';
const orderId = 'synthetic-internal-order';
const ops = [{ senderId: '71', chatId: '72' }, { senderId: '81', chatId: '82' }] as const;
const env = {
  NODE_ENV: 'production', SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true',
  SUPPORT_CHAT_BALE_POLLING_ENABLED: 'true',
  SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED: 'true',
  SUPPORT_CHAT_BALE_OWNER_TEST_DISCLOSURE_APPROVED: 'true',
  SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: owner,
  SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT: start.toISOString(),
  SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT: end.toISOString(),
};
const orderEnv = {
  ...env,
  SUPPORT_CHAT_BALE_OWNER_TEST_ORDER_ID: orderId,
  SUPPORT_CHAT_BALE_OWNER_TEST_AMOUNT_IRR: '50000',
};
const stub = (values: Record<string, string>) => Object.entries(values).forEach(([key, value]) => vi.stubEnv(key, value));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('owner-only commissioning policy', () => {
  it('is off by default, denies non-production, malformed, multiple and unapproved bindings', () => {
    expect(baleOwnerWindow({})).toBeNull();
    for (const invalid of [
      { NODE_ENV: 'staging' }, { SUPPORT_CHAT_BALE_OWNER_TEST_DISCLOSURE_APPROVED: 'false' }, { SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED: 'false' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: '[synthetic-owner-one,synthetic-owner-two]' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: 'synthetic-owner-one,synthetic-owner-two' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: ' synthetic-owner-one' }, { SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: '*' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT: '2026-12-17T00:15:00.001Z' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT: '2026-12-17T00:00:00.000Z' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT: '2026-12-17T03:30:00+03:30' },
      { SUPPORT_CHAT_BALE_OWNER_TEST_STARTS_AT: '2026-11-31T00:00:00.000Z' },
    ]) expect(baleOwnerWindow({ ...env, ...invalid })).toBeNull();
  });

  it('accepts only the exact owner within a strict UTC window; changing bounds changes the tag', () => {
    const window = baleOwnerWindow(env)!;
    expect(window.routingVersion).toMatch(/^bale-owner-v1:[0-9a-f]{64}$/u);
    expect(window.routingVersion).not.toContain(owner);
    expect(window.routingVersion).not.toBe(baleOwnerWindow({ ...env, SUPPORT_CHAT_BALE_OWNER_TEST_EXPIRES_AT: '2026-12-17T00:14:59.999Z' })?.routingVersion);
    expect(ownerWindowActive(window, +start - 1)).toBe(false);
    expect(ownerWindowActive(window, +start)).toBe(true);
    expect(ownerWindowActive(window, +end - 1)).toBe(true);
    expect(ownerWindowActive(window, +end)).toBe(false);
    expect(ownerWindowFor(owner, env, +start)).toEqual(window);
    expect(ownerWindowFor('synthetic-owner-two', env, +start)).toBeNull();
  });

  it('requires an exact internal order ID and bounded decimal amount, with no global flags', () => {
    expect(baleOwnerOrder(env)).toBeNull();
    expect(baleOwnerOrder(orderEnv)).toMatchObject({ orderId, amountRial: 50000n });
    for (const amount of ['0','1.1','-1','۵۰۰۰۰','010','9e10','9223372036854775808','99999999999999999999999999']) {
      expect(baleOwnerOrder({ ...orderEnv, SUPPORT_CHAT_BALE_OWNER_TEST_AMOUNT_IRR: amount })).toBeNull();
    }
    expect(baleOwnerOrder({ ...orderEnv, SUPPORT_CHAT_BALE_OWNER_TEST_ORDER_ID: orderId + ',other' })).toBeNull();
    expect(baleTextCutover({ ...env, SUPPORT_CHAT_BALE_TEXT_FORWARDING: 'true',
      SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED: 'true', SUPPORT_CHAT_CONTACT_REQUIRED: 'true',
      SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE: start.toISOString() })).toBeNull();
    expect(paidOrderBaleCutover({ ...orderEnv, SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED: 'true',
      SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED: 'true',
      SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER: start.toISOString() }, +start)).toBeNull();
  });

  it('fails closed at final delivery even if broad flags are stale, leaving generic support active', async () => {
    stub({ ...orderEnv, SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED: 'true', SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED: 'true' });
    vi.spyOn(Date,'now').mockReturnValue(+end);
    const http = vi.fn(async () => Response.json({ ok: true, result: { message_id: 7, chat: { id: 72, type: 'private' } } }));
    const wire = createBaleHttp('TEST:ONLY', http, {
      productionThrottle: true, paidOrderChats: ['72','82'], supportTextRecipients: ['72','82'],
    });
    const text = productionSupportNotice('5202da1b-cc11-4ff4-89ba-19462a851a0d', 'راهنمای کالای آزمایشی');
    await expect(wire.sendNotification({ chatId: '72', text })).rejects.toThrow();
    await expect(wire.sendPaidOrderNotification({ chatId: '72', text: '#سفارش_پرداخت_شده #ارسال' })).rejects.toThrow();
    expect(http).not.toHaveBeenCalled();
    await expect(wire.sendNotification({ chatId: '72', text: productionSupportNotice(null,null) })).resolves.toBe('7');
    expect(http).toHaveBeenCalledOnce();
  });

  it('does not open a broad selector or query if the owner order or window is absent or expired', async () => {
    stub(orderEnv);
    vi.spyOn(Date,'now').mockReturnValue(+end);
    const transaction = vi.fn();
    const prisma = { $transaction: transaction } as unknown as PrismaService;
    const action = { prisma, operators: ops, cutover: start, send: vi.fn(), signal: new AbortController().signal };
    await expect(processOnePaidOrderBale(action)).resolves.toBe('disabled');
    await expect(processOnePaidOrderBale({ ...action, ownerOrder: baleOwnerOrder(orderEnv) })).resolves.toBe('disabled');
    expect(transaction).not.toHaveBeenCalled();
  });
});
