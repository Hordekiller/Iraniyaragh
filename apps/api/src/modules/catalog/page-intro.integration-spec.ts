import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { PageIntroService } from './page-intro.service';

it('serializes page edits and restores history only through explicit publication', async () => {
  assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
  const db = new PrismaService();
  const page = 'help-checkout';
  const service = new PageIntroService(db, new AuditLogService(db));
  const actor = await db.user.create({ data: { email: randomUUID() + '@example.test' } });
  const initial = await service.read(page);
  const base = initial.version;
  const draft = (offset: number, text: string | null) => service.write(page, actor.id, { action: 'draft', text, expectedVersion: base + offset });
  const publish = (offset: number) => service.write(page, actor.id, { action: 'publish', expectedVersion: base + offset });
  try {
    const text = 'در این بخش مراحل ثبت سفارش را بخوانید.';
    await Promise.all([draft(0, text), draft(0, text)]);
    expect(await service.published(page)).toBe(initial.published);
    await expect(draft(0, 'نسخهٔ دیگر')).rejects.toMatchObject({ status: 409 });
    await Promise.all([publish(1), publish(1)]);
    const results = await Promise.allSettled([draft(2, 'متن بعدی'), draft(2, 'پیش‌نویس دیگر')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { response: { code: 'STALE_VERSION' } } });
    expect(await service.published(page)).toBe(text);
    await publish(3);
    const prior = (await service.read(page)).history[1]!;
    expect(prior.published).toBe(text);
    await expect(service.write(page, actor.id, { action: 'restore', expectedVersion: base + 4, source: base + 3 }))
      .rejects.toMatchObject({ status: 400 });
    const restore = { action: 'restore', expectedVersion: base + 4, source: prior.version } as const;
    await service.write(page, actor.id, restore);
    await service.write(page, actor.id, restore);
    expect(await service.published(page)).not.toBe(text);
    await publish(5);
    expect(await service.published(page)).toBe(text);
    await draft(6, null);
    await publish(7);
    expect(await service.published(page)).toBeNull();
    const events = await db.auditLog.findMany({ where: { actorId: actor.id } });
    expect(events).toHaveLength(8);
    expect(JSON.stringify(events)).not.toContain(text);
  } finally {
    await db.pageIntroRevision.deleteMany({ where: { page, version: { gt: base } } });
    await db.auditLog.deleteMany({ where: { actorId: actor.id } });
    await db.user.delete({ where: { id: actor.id } });
    await db.$disconnect();
  }
});
