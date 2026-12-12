import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { CatalogIdempotencyService } from '../catalog/catalog-idempotency.service';
import { InboxCampaignsService } from './inbox-campaigns.service';

describe.sequential('inbox campaign scheduling and consent', () => {
  const db = new PrismaService();
  const service = new InboxCampaignsService(db, new CatalogIdempotencyService(db), { record: async () => undefined } as never);
  const suffix = randomUUID().slice(0, 8);
  const actors = ['opted-in', 'revoked', 'never-opted', 'opted-late'].map(name => `inbox-fixture-${suffix}-${name}`);
  const campaignIds: string[] = [];
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await db.$connect();
    connected = true;
    for (const [index, id] of actors.entries()) {
      const digits = (BigInt(`0x${suffix}`) % 100_000_000n).toString().padStart(8, '0');
      const mobile = `+989${index}${digits}`;
      await db.user.create({ data: { id, mobile, status: 'ACTIVE', isMobileVerified: true, mobileVerifiedAt: new Date(),
        createdAt: new Date(Date.now() - 60_000) } });
      await db.customer.create({ data: { userId: id, mobile } });
    }
  });

  afterAll(async () => {
    if (!connected) return;
    await db.inAppNotification.deleteMany({ where: { userId: { in: actors } } });
    await db.inboxCampaign.deleteMany({ where: { id: { in: campaignIds } } });
    await db.catalogIdempotencyRecord.deleteMany({ where: { actorId: { in: actors } } });
    await db.customer.deleteMany({ where: { userId: { in: actors } } });
    await db.user.deleteMany({ where: { id: { in: actors } } });
    await db.$disconnect();
  });

  it('sends once during the specified period, respects consent and stops cancelled campaigns', async () => {
    const [opted, revoked, never, late] = actors;
    for (const id of actors) await expect(service.consent(id)).resolves.toEqual({ enabled: false });
    await service.setConsent(opted, true, 'explicit-opt-in');
    await service.setConsent(revoked, true, 'start-subscription');
    await service.setConsent(revoked, false, 'revoke-subscription');
    const start = new Date(Date.now() + 120_000);
    const end = new Date(start.getTime() + 120_000);
    const input = { title: 'اعلان آزمون ایزوله', body: 'محتوای آزمایشی', startsAt: start.toISOString(), endsAt: end.toISOString() };
    const scheduled = await service.schedule(opted, 'schedule-current', input);
    const cancelled = await service.schedule(opted, 'schedule-cancelled', input);
    campaignIds.push(scheduled.id, cancelled.id);
    await expect(service.schedule(opted, 'schedule-current', input)).resolves.toMatchObject({ id: scheduled.id });
    await expect(service.cancel(opted, cancelled.id, cancelled.version + 1, 'cancel-stale')).rejects.toMatchObject({ status: 409 });
    await expect(service.cancel(opted, cancelled.id, cancelled.version, 'cancel-current')).resolves.toMatchObject({
      cancelledAt: expect.any(String),
    });
    await db.inboxCampaignConsent.create({ data: { userId: late, optedInAt: new Date(start.getTime() + 1) } });
    await expect(service.dispatch(new Date(start.getTime() - 1))).resolves.toBe(0);
    const results = await Promise.all([service.dispatch(new Date(start.getTime() + 2)), service.dispatch(new Date(start.getTime() + 2))]);
    expect(results.reduce((sum, value) => sum + value, 0)).toBe(1);
    await expect(service.dispatch(new Date(start.getTime() + 15))).resolves.toBe(0);
    const recipients = await db.inAppNotification.findMany({ where: { userId: { in: actors }, kind: 'COMMERCE_CAMPAIGN' } });
    expect(recipients.map(row => row.userId)).toEqual([opted]);
    expect(recipients.some(row => [revoked, never, late].includes(row.userId))).toBe(false);
    expect((await service.list()).find(row => row.id === scheduled.id)).toMatchObject({ delivered: 1, completedAt: expect.any(String) });
  });
});
