import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { StorefrontContactsService } from './storefront-contacts.service';
import { StorefrontFooterService } from './storefront-footer.service';

describe.sequential('Public identity disposable PostgreSQL lifecycle', () => {
  const prisma = new PrismaService();
  const audit = new AuditLogService(prisma);
  const contacts = new StorefrontContactsService(prisma, audit);
  const footer = new StorefrontFooterService(prisma, audit, contacts);
  const run = randomUUID();
  let actor = '', connected = false, ownsConfig = false;
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
    // This test owns only a previously absent singleton in this disposable DB.
    if (await prisma.storefrontContactConfig.findUnique({ where: { id: 'storefront' } })) throw new Error('Expected an isolated empty contact singleton');
    ownsConfig = true;
    actor = (await prisma.user.create({ data: { email: `identity-${run}@example.test` } })).id;
  });
  afterAll(async () => {
    if (!connected) return;
    if (ownsConfig) await prisma.storefrontContactConfig.deleteMany({ where: { id: 'storefront' } });
    if (actor) {
      await prisma.auditLog.deleteMany({ where: { actorId: actor } });
      await prisma.user.deleteMany({ where: { id: actor } });
    }
    await prisma.$disconnect();
  });
  it('keeps the same version and lock across publication, prior client writes, reset and stale conflict', async () => {
    expect((await footer.readPublic()).identity).toEqual(defaultStorefrontIdentity());
    const identity = { footerTagline: 'متن آزمایشی', organizationDescription: 'معرفی آزمایشی فروشگاه' };
    expect(await contacts.updateIdentity(actor, run, { expectedVersion: 0, identity })).toMatchObject({ version: 1, identity });
    const links = [{ id: 'test', channel: 'other', label: 'نشانی آزمایشی', value: 'https://example.test/' }];
    await contacts.update(actor, run + '-contacts', { expectedVersion: 1, links, trustSeal: null });
    expect((await footer.readPublic()).identity).toEqual(identity);
    expect(await contacts.readAdmin()).toMatchObject({ version: 2, identity, links, trustSeal: null });
    await expect(contacts.updateIdentity(actor, run + '-stale', { expectedVersion: 1, identity: null })).rejects.toMatchObject({ status: 409 });
    expect(await contacts.updateIdentity(actor, run + '-reset', { expectedVersion: 2, identity: null })).toMatchObject({ version: 3, identity: defaultStorefrontIdentity() });
    expect(await prisma.storefrontContactConfig.findUnique({ where: { id: 'storefront' } })).toMatchObject({ publicIdentity: null, links, trustSeal: { disabled: true }, version: 3 });
    expect((await footer.readPublic()).identity).toEqual(defaultStorefrontIdentity());
    expect(await prisma.auditLog.count({ where: { actorId: actor, action: 'storefront.identity.updated' } })).toBe(2);
  });
});
