import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import type { AuthPrincipalContext } from '../auth/auth-principal.service';
import { SupportChatController } from './support-chat.controller';

it('captures only new active panel contact scopes while the external text/order modes remain off', async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const dir = await mkdtemp(join(tmpdir(), 'iy-panel-capture.'));
  const file = join(dir, 'fixture.json');
  const prisma = new PrismaService();
  const rollback = new Error('rollback synthetic chat');
  const denyFetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No external network in capture fixture.'));
  const cutover = new Date(Date.now() - 3_000);
  const localKey = (offset: number) => Buffer.from(Array.from({ length: 32 }, (_, i) => i + offset)).toString('hex');
  const config = (offset: number) => writeFile(file, JSON.stringify({
    botUsername: 'Iraniyaragh_bot', verificationKeyHex: localKey(offset),
    operators: [{ senderId: '51', chatId: '52' }, { senderId: '61', chatId: '62' }],
  }), { mode: 0o600 });
  for (const [k,v] of Object.entries({
    NODE_ENV: 'production', SUPPORT_CHAT_ENABLED: 'true', SUPPORT_CHAT_BALE_OUTBOX_ENABLED: 'true',
    SUPPORT_CHAT_CONTACT_REQUIRED: 'true', SUPPORT_CHAT_BALE_OPERATOR_COORDINATION: 'true',
    SUPPORT_CHAT_BALE_PANEL_ENABLED: 'false', SUPPORT_CHAT_BALE_PANEL_CUTOVER: cutover.toISOString(),
    SUPPORT_CHAT_BALE_PANEL_SECRET_FILE: file, SUPPORT_CHAT_BALE_OWNER_TEST_ENABLED: 'false',
    SUPPORT_CHAT_BALE_TEXT_FORWARDING: 'false', SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED: 'false',
  })) vi.stubEnv(k,v);
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tehran'`;
      const appDb = {
        $transaction: (fn: (value: Prisma.TransactionClient) => Promise<unknown>) => fn(tx),
      } as unknown as PrismaService;
      const digits = (BigInt('0x' + randomUUID().replaceAll('-', '')) % 100_000_000n).toString().padStart(8, '0');
      const original = '+989' + digits + '1', changed = '+989' + digits + '2';
      const user = await tx.user.create({ data: {
        mobile: original, status: 'ACTIVE', isMobileVerified: true, createdAt: new Date(+cutover - 60_000),
        mobileVerifiedAt: new Date(+cutover - 30_000),
      } });
      const principal = { userId: user.id } as AuthPrincipalContext;
      const controller = new SupportChatController(appDb);
      const append = (mobile?: string, key = randomUUID()) => controller.append(principal, {
        clientKey: key, content: 'متن آزمایشی داخلی', ...(mobile ? { contact: { name: 'مشتری آزمایشی', mobile } } : {}),
      });
      const scope = async (id: string) => {
        const [row] = await tx.$queryRaw<{ panel: string | null; external: string | null }[]>`
          SELECT "balePanelContactGeneration" AS panel, "baleTextRoutingVersion" AS external
          FROM "SupportChatMessage" WHERE "id" = ${id}`;
        expect(row.external).toBeNull();
        return row.panel;
      };
      const replayKey = randomUUID();
      const prior = (await append(original, replayKey)).data.message.id;
      expect(await scope(prior)).toBeNull();
      vi.stubEnv('SUPPORT_CHAT_BALE_PANEL_ENABLED', 'true');
      const missingConfig = (await append()).data.message.id;
      expect(await scope(missingConfig)).toBeNull();
      await config(1);
      expect((await append(undefined, replayKey)).data.message.id).toBe(prior);
      expect(await scope(prior)).toBeNull();
      const first = (await append()).data.message.id;
      const generation = await scope(first);
      expect(generation).toMatch(/^[a-f0-9]{64}$/u);
      expect(await scope((await append()).data.message.id)).toBe(generation);

      // A new verification generation, even for the same mobile, cannot
      // adopt rows from the preceding generation.
      await tx.user.update({ where: { id: user.id }, data: { mobileVerifiedAt: new Date(+cutover - 20_000) } });
      const verifiedAgain = await scope((await append()).data.message.id);
      expect(verifiedAgain).toMatch(/^[a-f0-9]{64}$/u);
      expect(verifiedAgain).not.toBe(generation);

      await tx.user.update({ where: { id: user.id }, data: { mobile: changed, mobileVerifiedAt: new Date(+cutover - 10_000) } });
      await expect(append()).rejects.toMatchObject({ status: 400 });
      const changedMobile = await scope((await append(changed)).data.message.id);
      expect(changedMobile).not.toBe(verifiedAgain);

      await config(13);
      const rotatedConfig = await scope((await append()).data.message.id);
      expect(rotatedConfig).toMatch(/^[a-f0-9]{64}$/u);
      expect(rotatedConfig).not.toBe(changedMobile);
      expect(await scope(first)).toBe(generation);
      expect(await scope(missingConfig)).toBeNull();
      expect(denyFetch).not.toHaveBeenCalled();
      throw rollback;
    }, { timeout: 10_000 }).catch(error => { if (error !== rollback) throw error; });
  } finally {
    denyFetch.mockRestore();
    vi.unstubAllEnvs();
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
