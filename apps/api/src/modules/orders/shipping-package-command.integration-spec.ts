import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { AuditLogService } from '../audit/audit-log.service';
import { ShippingPackageCatalogService } from './shipping-package-catalog.service';

// The command's durable immutable records must not be deleted to reset a test.
// This integration suite writes only unique fixture codes in the guarded disposable DB.
describe.sequential('Shipping package command concurrency in PostgreSQL', () => {
  const prisma = new PrismaService();
  const service = new ShippingPackageCatalogService(prisma, new AuditLogService(prisma));
  const suffix = randomUUID().replaceAll('-', '');
  const actor = `package-command-${suffix}`;
  const code = `a-package-${suffix}`;
  const draft = { expectedRevision: null, title: 'Measured fixture', reason: 'Recorded evidence', emptyWeightGrams: 100, innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 100,
    outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 110, maxGrossWeightGrams: 1000, allowedClasses: ['STANDARD'], protectsFragile: false,
    costRial: '0', costEvidenceReference: 'fixture/receipt-1', measuredAt: '2026-01-01T10:00:00Z' };
  let connected = false;
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect(); connected = true;
    await prisma.user.create({ data: { id: actor, email: `${suffix}@example.test`, status: 'ACTIVE', isEmailVerified: true, emailVerifiedAt: new Date(), createdAt: new Date(Date.now() - 60000) } });
  });
  afterAll(async () => { if (connected) await prisma.$disconnect(); });
  it('serializes simultaneous same-key draft requests into one revision and audit event', async () => {
    const responses = await Promise.all(Array.from({ length: 4 }, () => service.draft(actor, 'fixture-request', code, draft, 'draft-key')));
    responses.forEach(row => expect(row).toEqual(responses[0]));
    expect(await prisma.shippingPackageRevision.count({ where: { code } })).toBe(1);
    expect(await prisma.shippingPackageCommand.count({ where: { actorId: actor } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { actorId: actor, entityType: 'shipping_package' } })).toBe(1);
    await expect(service.draft(actor, 'fixture-request', `${code}-other`, draft, 'draft-key')).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
  });
  it('accepts only one concurrent approval of same latest draft with distinct keys', async () => {
    const input = { expectedRevision: 1, reason: 'Checked physical evidence' };
    const outcomes = await Promise.allSettled(['approve-a','approve-b'].map(key => service.approve(actor, 'fixture-request', code, input, key)));
    const winner = outcomes.find(r => r.status === 'fulfilled');
    expect(outcomes.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(r => r.status === 'rejected')).toMatchObject({ reason: { response: { code: 'STALE_VERSION' } } });
    expect(winner).toMatchObject({ value: { status: 'APPROVED', revision: 2, costRial: '0', quoteEligible: false } });
    const current = await prisma.shippingPackageRevision.findFirstOrThrow({ where: { code }, orderBy: { revision: 'desc' }, include: { command: true } });
    expect(current.command?.costEvidenceReference).toBe('fixture/receipt-1');
    expect(await prisma.shippingPackageRevision.count({ where: { code } })).toBe(2);
    expect(await prisma.auditLog.count({ where: { actorId: actor, entityType: 'shipping_package' } })).toBe(2);
  });
  it('latest-only cursor read hides obsolete approval after retirement', async () => {
    const retired = await service.retire(actor, 'fixture-request', code, { expectedRevision: 2, reason: 'Withdrawn' }, 'retire');
    expect(await service.read(code)).toMatchObject(retired);
    const result = await service.list({ afterCode: code.slice(0,-1), limit: '100' });
    expect(result.items.filter(row => row.code === code)).toEqual([expect.objectContaining({ code, revision: retired.revision, status: retired.status })]);
    expect(retired).toMatchObject({ status: 'RETIRED', physicalApproved: false, quoteEligible: false });
  });
});
