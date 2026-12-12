import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { CustomersService } from './customers.service';

describe('Customer trade-account lifecycle', () => {
  const prisma = new PrismaService();
  const service = new CustomersService(prisma, new AuditLogService(prisma));
  const run = randomUUID();
  const customerId = `trade-customer-${run}`;
  const owner = `trade-owner-${run}`;
  const staff = `trade-staff-${run}`;
  const context = (actorId: string, idempotencyKey: string) => ({ actorId, idempotencyKey, requestId: null });
  let connected = false;

  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    connected = true;
    await prisma.user.createMany({ data: [owner, staff].map(id => ({ id, email: `${id}@example.test` })) });
    const suffix = run.replace(/\D/gu, '').padEnd(9, '0').slice(0, 9);
    await prisma.customer.create({ data: { id: customerId, userId: owner, mobile: `+989${suffix}` } });
  });

  afterAll(async () => {
    if (!connected) return;
    await prisma.auditLog.deleteMany({ where: { entityId: customerId } });
    await prisma.customerCommandRecord.deleteMany({ where: { actorId: { in: [owner, staff] } } });
    await prisma.customerTradeAccount.deleteMany({ where: { customerId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, staff] } } });
    await prisma.$disconnect();
  });

  it('requires an owned active customer and records only valid, versioned transitions', async () => {
    await expect(service.readTradeForUser(owner)).resolves.toBeNull();
    await expect(service.readTradeForUser(staff)).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
    const input = { expectedVersion: 0, businessName: ' Test Workshop ' };
    const applicant = context(owner, 'apply-trade-01');
    const [applied, replay] = await Promise.all([
      service.applyForTrade(input, applicant),
      service.applyForTrade(input, applicant),
    ]);
    expect(applied).toMatchObject({ businessName: 'Test Workshop', status: 'PENDING', version: 1 });
    expect(replay).toEqual(applied);
    const pending = await service.list({ page: 1, perPage: 10, search: (await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).mobile, tradeStatus: 'PENDING' });
    expect(pending.items.map(item => item.id)).toContain(customerId);
    await expect(service.applyForTrade({ ...input, expectedVersion: 1 }, context(owner, 'apply-trade-02')))
      .rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    await expect(service.reviewTrade(customerId, { expectedVersion: 1, status: 'REVOKED' }, context(staff, 'review-trade-00')))
      .rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    await expect(service.reviewTrade(customerId, { expectedVersion: 1, status: 'APPROVED' }, context(staff, 'review-trade-01')))
      .resolves.toMatchObject({ status: 'APPROVED', version: 2 });
    await expect(service.reviewTrade(customerId, { expectedVersion: 1, status: 'REJECTED' }, context(staff, 'review-trade-02')))
      .rejects.toMatchObject({ response: { code: 'VERSION_CONFLICT' } });
    await expect(service.reviewTrade(customerId, { expectedVersion: 2, status: 'REVOKED' }, context(staff, 'review-trade-03')))
      .resolves.toMatchObject({ status: 'REVOKED', version: 3 });
    await expect(service.applyForTrade({ ...input, expectedVersion: 3 }, context(owner, 'apply-trade-03')))
      .resolves.toMatchObject({ status: 'PENDING', version: 4 });
    const logs = await prisma.auditLog.findMany({ where: { entityId: customerId } });
    expect(logs).toHaveLength(4);
    expect(JSON.stringify(logs)).not.toContain('Test Workshop');
  });
});
