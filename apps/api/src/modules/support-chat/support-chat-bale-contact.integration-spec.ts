import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { expandOneBaleNotice, SupportChatBaleAdapter } from './support-chat-bale.adapter';
import { BALE_TEXT_ROUTING_VERSION, genericSupportNotice } from './support-chat-bale-text';
import { SupportChatController } from './support-chat.controller';

const operators = [{ senderId: '51', chatId: '52' }, { senderId: '61', chatId: '62' }] as const;
const firstName = 'مشتری نخست';
const freshName = 'مشتری دوم';

const message = (content: string, mobile?: string, name = firstName) => ({
  clientKey: randomUUID(), content, ...(mobile ? { contact: { name, mobile } } : {}),
});

async function isolated(run: (fixture: {
  tx: Prisma.TransactionClient; cutover: Date; principal: AuthPrincipalContext; reference: () => Promise<string>;
  oldMobile: string; newMobile: string; appDb: PrismaService; controller: SupportChatController;
}) => Promise<void>) {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const control = new PrismaService();
  const rollback = new Error('rollback synthetic chat');
  const denyFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No external network in support integration tests.'));
  const cutoff = new Date(Date.now() - 5000);
  for (const [k,v] of Object.entries({
    SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true', SUPPORT_CHAT_CONTACT_REQUIRED: 'true',
    SUPPORT_CHAT_BALE_TEXT_FORWARDING: 'true', SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED: 'true',
    SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE: cutoff.toISOString(), SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED: 'false',
    SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED: 'false',
  })) vi.stubEnv(k,v);
  try {
    await control.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tehran'`;
      const appDb = {
        $transaction: (fn: (value: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
        $executeRaw: tx.$executeRaw.bind(tx), $queryRaw: tx.$queryRaw.bind(tx),
      } as unknown as PrismaService;
      const digits = (BigInt('0x' + randomUUID().replaceAll('-', '')) % 100_000_000n).toString().padStart(8, '0');
      const oldMobile = '+989' + digits + '1', newMobile = '+989' + digits + '2';
      const user = await tx.user.create({ data: {
        mobile: oldMobile, status: 'ACTIVE', isMobileVerified: true, createdAt: new Date(+cutoff - 60000),
        mobileVerifiedAt: new Date(+cutoff - 30000),
      } });
      await run({
        tx, cutover: cutoff, principal: { userId: user.id } as AuthPrincipalContext,
        reference: async () => (await tx.supportConversation.findUniqueOrThrow({ where: { ownerId: user.id } })).id,
        oldMobile, newMobile, appDb, controller: new SupportChatController(appDb),
      });
      expect(denyFetch).not.toHaveBeenCalled();
      throw rollback;
    }, { timeout: 10000 }).catch(error => { if (error !== rollback) throw error; });
  } finally { denyFetch.mockRestore(); vi.unstubAllEnvs(); await control.$disconnect(); }
}

function transport() {
  const values: { chatId: string; text: string }[] = [];
  return {
    values,
    sendNotification: vi.fn(async (value: (typeof values)[number]) => {
      expect(operators.map(({ chatId }) => chatId)).toContain(value.chatId);
      values.push(value);
      return String(values.length);
    }),
  };
}

it('reconfirms changed mobile without republishing old or legacy messages in both operator chats', async () => {
  await isolated(async ({ tx, cutover, principal, reference, oldMobile, newMobile, appDb, controller }) => {
    const notifications = transport();
    const adapters = operators.map(op => new SupportChatBaleAdapter(appDb, op, notifications, cutover, operators));
    const drain = async () => {
      expect(await expandOneBaleNotice(appDb, operators)).toBe('expanded');
      for (const a of adapters) expect(await a.deliverOne()).toBe('delivered');
      return notifications.values.slice(-2);
    };
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING', 'false');
    expect((await controller.messages(principal)).data.contact).toEqual({ required: true, verifiedMobile: oldMobile });
    await expect(controller.append(principal, message('پیام بدون ثبت نام'))).rejects.toMatchObject({ status: 400 });
    await expect(controller.append(principal, message('شمارهٔ نامطابق', newMobile))).rejects.toMatchObject({ status: 400 });
    const off = await controller.append(principal, message('پیام قبل از اجازهٔ ارسال متن', oldMobile));
    expect((await tx.supportChatMessage.findUniqueOrThrow({ where: { id: off.data.message.id } })).baleTextRoutingVersion).toBeNull();
    vi.stubEnv('SUPPORT_CHAT_BALE_TEXT_FORWARDING', 'true');
    const generic = genericSupportNotice(await reference());
    expect((await drain()).map(x => x.text)).toEqual([generic, generic]);

    const legacy = await controller.append(principal, message('پیام با نشان قدیمی'));
    await tx.supportChatMessage.update({
      where: { id: legacy.data.message.id }, data: { baleTextRoutingVersion: BALE_TEXT_ROUTING_VERSION },
    });
    expect((await drain()).map(x => x.text)).toEqual([generic, generic]);

    const approved = 'پیام با شمارهٔ ثبت‌شده';
    const current = await controller.append(principal, message(approved));
    const stored = await tx.supportChatMessage.findUniqueOrThrow({ where: { id: current.data.message.id } });
    expect(stored.baleTextRoutingVersion).toMatch(/^bale-support-v2:[0-9a-f]{64}$/u);
    expect(stored.baleTextRoutingVersion).not.toContain(oldMobile);
    const delivered = await drain();
    expect(delivered.map(x => x.chatId)).toEqual(['52','62']);
    expect(delivered.every(x => x.text.includes(firstName) && x.text.includes(oldMobile) && x.text.includes(approved))).toBe(true);

    const waiting = 'پیام منتظر پیش از تغییر شماره';
    await controller.append(principal, message(waiting));
    await tx.user.update({ where: { id: principal.userId }, data: { mobile: newMobile, mobileVerifiedAt: new Date(+cutover - 1000) } });
    expect((await controller.messages(principal)).data.contact).toEqual({ required: true, verifiedMobile: newMobile });
    await expect(controller.append(principal, message('به تایید دوباره نیاز دارد'))).rejects.toMatchObject({ status: 400 });
    await expect(controller.append(principal, message('شمارهٔ قبلی معتبر نیست', oldMobile))).rejects.toMatchObject({ status: 400 });
    const freshBody = 'پیام پس از تایید دوباره';
    await controller.append(principal, message(freshBody, newMobile, freshName));
    expect((await controller.messages(principal)).data.contact).toEqual({ required: false, verifiedMobile: newMobile });
    // A rollback-only fixture shares the same transaction timestamp, so do
    // not assume which of the two ROOT IDs wins the existing ordering tie.
    const queued = [...await drain(), ...await drain()];
    expect(queued.filter(x => x.text === generic).map(x => x.chatId).sort()).toEqual(['52','62']);
    expect(queued.filter(x => x.text.includes(freshName) && x.text.includes(newMobile) &&
      x.text.includes(freshBody) && !x.text.includes(waiting) && !x.text.includes(oldMobile))
      .map(x => x.chatId).sort()).toEqual(['52','62']);

    await controller.append(principal, message('پیام پیش از لغو تایید شماره'));
    await tx.user.update({ where: { id: principal.userId }, data: { isMobileVerified: false, mobileVerifiedAt: null } });
    expect((await controller.messages(principal)).data.contact).toEqual({ required: true, verifiedMobile: null });
    await expect(controller.append(principal, message('شماره تایید نشده است', newMobile))).rejects.toMatchObject({ status: 400 });
    expect((await drain()).map(x => x.text)).toEqual([generic, generic]);
  });
});

it('rechecks the current verified contact and same policy cutoff before each recipient dispatch', async () => {
  await isolated(async ({ tx, cutover, principal, reference, oldMobile, appDb, controller }) => {
    await controller.append(principal, message('پیام فرصت ارسال', oldMobile));
    expect(await expandOneBaleNotice(appDb, operators)).toBe('expanded');
    const generic = genericSupportNotice(await reference());
    const notifications = transport();
    const mutateBeforePreflight = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      // Only after the claim passed, model newly observed account state with
      // the same number but a changed verification generation.
      expect(strings.join('')).toContain('n."leaseId"');
      await tx.user.update({ where: { id: principal.userId }, data: { mobileVerifiedAt: new Date(+cutover - 1000) } });
      return tx.$queryRaw(strings, ...values);
    });
    const first = new SupportChatBaleAdapter({
      ...appDb, $queryRaw: mutateBeforePreflight,
    } as unknown as PrismaService, operators[0], notifications, cutover);
    const second = new SupportChatBaleAdapter(appDb, operators[1], notifications, cutover);
    expect(await first.deliverOne()).toBe('delivered');
    expect(await second.deliverOne()).toBe('delivered');
    expect(mutateBeforePreflight).toHaveBeenCalledTimes(1);
    expect(notifications.values.map(x => x.text)).toEqual([generic, generic]);

    await controller.append(principal, message('پیام متعلق به بازهٔ قبلی'));
    expect(await expandOneBaleNotice(appDb, operators)).toBe('expanded');
    const otherCutoff = new Date(+cutover + 100);
    for (const op of operators) {
      expect(await new SupportChatBaleAdapter(appDb, op, notifications, otherCutoff).deliverOne()).toBe('delivered');
    }
    expect(notifications.values.slice(-2).map(x => x.text)).toEqual([generic, generic]);
  });
});

it('suppresses deleted account content even if deletion first appears after claim', async () => {
  await isolated(async ({ tx, cutover, principal, reference, oldMobile, appDb, controller }) => {
    await controller.append(principal, message('پیام پیش از حذف حساب', oldMobile));
    expect(await expandOneBaleNotice(appDb, operators)).toBe('expanded');
    const generic = genericSupportNotice(await reference());
    const notifications = transport();
    const retireAfterClaim = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      expect(strings.join('')).toContain('n."leaseId"');
      const updated = await tx.user.update({ where: { id: principal.userId }, data: { status: 'DELETED', deletedAt: new Date() } });
      expect(updated.status).toBe('DELETED');
      expect(updated.isMobileVerified).toBe(true);
      expect(updated.deletedAt).not.toBeNull();
      return tx.$queryRaw(strings, ...values);
    });
    const first = new SupportChatBaleAdapter({
      ...appDb, $queryRaw: retireAfterClaim,
    } as unknown as PrismaService, operators[0], notifications, cutover);
    expect(await first.deliverOne()).toBe('delivered');
    expect(retireAfterClaim).toHaveBeenCalledTimes(1);
    expect(await new SupportChatBaleAdapter(appDb, operators[1], notifications, cutover).deliverOne()).toBe('delivered');
    expect(notifications.values.map(x => x.text)).toEqual([generic, generic]);
    expect((await controller.messages(principal)).data.contact).toEqual({ required: true, verifiedMobile: null });
    await expect(controller.append(principal, message('پیام پس از حذف حساب', oldMobile))).rejects.toMatchObject({ status: 400 });
  });
});
