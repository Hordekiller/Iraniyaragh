import { describe, expect, it, vi } from 'vitest';
import type { ShippingPackageRevision } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { AuditLogService } from '../audit/audit-log.service';
import { REQUIRE_AUTH_LEVEL, REQUIRE_FRESH_AUTH, REQUIRE_PERMISSION } from '../auth/auth.guard';
import { ShippingPackageCatalogController } from './shipping-package-catalog.controller';
import { ShippingPackageCatalogService } from './shipping-package-catalog.service';
import { packageDraftInput, packageListInput, packageStatusInput } from './shipping-package-catalog.validation';

const draft = { expectedRevision: null, reason: 'Measured fixture', title: 'Carton', emptyWeightGrams: 100, innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 100,
  outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 110, maxGrossWeightGrams: 1000, allowedClasses: ['STANDARD'], protectsFragile: false,
  costRial: null, costEvidenceReference: null, measuredAt: '2026-01-01T10:00:00Z' };
const status = (expectedRevision: number) => ({ expectedRevision, reason: 'Reviewed fixture evidence' });
const fixedTime = new Date('2026-01-02T10:00:00Z');

describe('package catalog input and staff gates', () => {
  it('distinguishes unknown and evidenced zero cost, canonicalizes class order and time', () => {
    expect(packageDraftInput(draft, fixedTime)).toMatchObject({ costRial: null, costEvidenceReference: null, measuredAt: '2026-01-01T10:00:00.000Z' });
    expect(packageDraftInput({ ...draft, costRial: '0', costEvidenceReference: 'receipt/100', allowedClasses: ['LONG', 'STANDARD'] }, fixedTime)).toMatchObject({ costRial: '0', allowedClasses: ['STANDARD', 'LONG'] });
  });
  it.each([
    { status: 'APPROVED' }, { actorId: 'other' }, { revision: 1 }, { quoteEligible: true }, { expectedRevision: undefined }, { expectedRevision: 0 },
    { allowedClasses: [] }, { allowedClasses: ['STANDARD', 'STANDARD'] }, { allowedClasses: ['UNKNOWN'] }, { allowedClasses: ['FRAGILE'] },
    { emptyWeightGrams: 0 }, { innerLengthMm: 1.5 }, { outerLengthMm: 199 }, { maxGrossWeightGrams: 100 },
    { costRial: '0' }, { costEvidenceReference: 'receipt' }, { costRial: '01', costEvidenceReference: 'receipt' }, { costRial: '9223372036854775808', costEvidenceReference: 'receipt' },
    { measuredAt: '2026-02-31T10:00:00Z' }, { measuredAt: '2026-01-03T10:00:00Z' }, { reason: '\t' },
  ])('rejects invalid or caller-owned fields %j', patch => { expect(() => packageDraftInput({ ...draft, ...patch }, fixedTime)).toThrow(); });
  it('rejects changed physical evidence in approval and bounds cursor reads', () => {
    expect(() => packageStatusInput({ ...status(1), costRial: '1' })).toThrow();
    expect(packageListInput({})).toEqual({ afterCode: null, limit: 25 });
    expect(packageListInput({ afterCode: 'test-1', limit: '100' })).toEqual({ afterCode: 'test-1', limit: 100 });
    expect(() => packageListInput({ limit: '101' })).toThrow();
    expect(() => packageListInput({ status: 'APPROVED' })).toThrow();
  });
  it('uses separate staff read, draft and approval permissions plus fresh MFA on mutations', () => {
    expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL, ShippingPackageCatalogController)).toBe('STAFF_MFA');
    expect(Reflect.getMetadata(REQUIRE_PERMISSION, ShippingPackageCatalogController)).toBe('shipping.packages.read');
    expect(Reflect.getMetadata(REQUIRE_PERMISSION, ShippingPackageCatalogController.prototype.read)).toBe('shipping.packages.read');
    for (const [method, permission] of [['draft', 'shipping.packages.manage'], ['approve', 'shipping.packages.approve'], ['retire', 'shipping.packages.approve']] as const) {
      const handler = ShippingPackageCatalogController.prototype[method];
      expect(Reflect.getMetadata(REQUIRE_PERMISSION, handler)).toBe(permission);
      expect(Reflect.getMetadata(REQUIRE_AUTH_LEVEL, handler)).toBe('STAFF_MFA');
      expect(Reflect.getMetadata(REQUIRE_FRESH_AUTH, handler)).toBe(true);
    }
  });
});

function fixture() {
  type Command = { actorId: string; keyHash: string; payloadHash: string; revisionId: string; costEvidenceReference: string | null };
  const rows: ShippingPackageRevision[] = [];
  const commands: Command[] = [];
  const executeRaw = vi.fn(async () => 1);
  const audit = { record: vi.fn(async () => undefined) };
  const revision = {
    findFirst: vi.fn(async ({ where }: { where: { code: string } }) => {
      const row = rows.filter(r => r.code === where.code).sort((a, b) => b.revision - a.revision)[0];
      return row ? { ...row, command: commands.find(c => c.revisionId === row.id) ?? null } : null;
    }),
    create: vi.fn(async ({ data }: { data: Omit<ShippingPackageRevision, 'id' | 'createdAt'> }) => {
      const row = { ...data, id: `rev-${rows.length + 1}`, createdAt: fixedTime };
      rows.push(row); return row;
    }),
  };
  const command = {
    findUnique: vi.fn(async ({ where }: { where: { actorId_keyHash: { actorId: string; keyHash: string } } }) => {
      const c = commands.find(row => row.actorId === where.actorId_keyHash.actorId && row.keyHash === where.actorId_keyHash.keyHash);
      return c ? { ...c, revision: rows.find(row => row.id === c.revisionId)! } : null;
    }),
    create: vi.fn(async ({ data }: { data: Command }) => { commands.push(data); return data; }),
  };
  const tx = { $executeRaw: executeRaw, shippingPackageRevision: revision, shippingPackageCommand: command };
  const db = { ...tx, $transaction: vi.fn(async (run: (connection: typeof tx) => Promise<unknown>) => run(tx)),
    $queryRaw: vi.fn(async () => rows.filter(row => !rows.some(other => other.code === row.code && other.revision > row.revision)).sort((a,b) => a.code.localeCompare(b.code))) };
  return { rows, commands, audit, db, service: new ShippingPackageCatalogService(db as unknown as PrismaService, audit as unknown as AuditLogService) };
}
const actor = 'actor'; const request = 'request-1'; const code = 'carton-test';
describe('package revision commands (transaction contract)', () => {
  it('replays canonical same-key input exactly once, rejects different code/scope/payload, audits in same transaction', async () => {
    const { service, db, audit, rows, commands } = fixture();
    const initial = await service.draft(actor, request, code, draft, 'retry');
    expect(await service.draft(actor, 'request-2', code, { ...draft, allowedClasses: ['STANDARD'] }, 'retry')).toEqual(initial);
    expect(rows).toHaveLength(1); expect(commands).toHaveLength(1); expect(audit.record).toHaveBeenCalledTimes(1); expect(db.$executeRaw).toHaveBeenCalledTimes(2);
    await expect(service.draft(actor, request, 'other', draft, 'retry')).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(service.approve(actor, request, code, status(1), 'retry')).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(service.draft(actor, request, code, { ...draft, title: 'changed' }, 'retry')).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    expect(rows).toHaveLength(1);
  });
  it('physically approves exact latest draft, preserves unknown cost and always disables quotes', async () => {
    const { service, rows, commands, audit } = fixture();
    await service.draft(actor, request, code, draft, 'draft');
    const approved = await service.approve('approver', request, code, status(1), 'approve');
    expect(approved).toMatchObject({ status: 'APPROVED', revision: 2, physicalApproved: true, costKnown: false, quoteEligible: false, costRial: null });
    expect(approved).not.toHaveProperty('costEvidenceReference');
    expect(await service.read(code)).toMatchObject({ costEvidenceReference: null, evidenceTracked: true, recordedActorId: 'approver' });
    expect(rows.map(r => [r.actorId,r.status,r.revision])).toEqual([[actor,'DRAFT',1],['approver','APPROVED',2]]);
    expect(commands[1].costEvidenceReference).toBeNull();
    expect(audit.record).toHaveBeenCalledTimes(2);
    await expect(service.approve('approver', request, code, status(2), 'approve-again')).rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    await expect(service.draft(actor, request, code, { ...draft, expectedRevision: 1 }, 'stale')).rejects.toMatchObject({ response: { code: 'STALE_VERSION' } });
  });
  it('copies recorded cost evidence on approval and retirement; current draft/retired never revive earlier approval', async () => {
    const { service, commands } = fixture();
    await service.draft(actor, request, code, { ...draft, costRial: '0', costEvidenceReference: 'receipt/1' }, 'draft');
    await service.approve(actor, request, code, status(1), 'approve');
    const retired = await service.retire(actor, request, code, status(2), 'retire');
    expect(retired).toMatchObject({ status: 'RETIRED', costRial: '0', costKnown: true, physicalApproved: false, quoteEligible: false });
    expect(commands.map(c => c.costEvidenceReference)).toEqual(['receipt/1','receipt/1','receipt/1']);
    expect(await service.read(code)).toMatchObject({ ...retired, costEvidenceReference: 'receipt/1', recordedReason: 'Reviewed fixture evidence', evidenceTracked: true });
    await service.draft(actor, request, code, { ...draft, expectedRevision: 3 }, 'draft-2');
    expect(await service.read(code)).toMatchObject({ status: 'DRAFT', revision: 4, quoteEligible: false });
    expect((await service.list({})).items).toHaveLength(1); expect((await service.list({})).items[0].status).toBe('DRAFT');
    expect((await service.list({})).items[0]).not.toHaveProperty('costEvidenceReference');
    expect((await service.list({})).items[0]).not.toHaveProperty('recordedReason');
    // Retry an old successful approval after retirement/draft returns that immutable evidence, not the current head.
    expect(await service.approve(actor, request, code, status(1), 'approve')).toMatchObject({ status: 'APPROVED', revision: 2, quoteEligible: false });
  });
  it('blocks approval of untracked direct data and missing code', async () => {
    const { service, commands } = fixture();
    await service.draft(actor, request, code, draft, 'draft'); commands.length = 0;
    await expect(service.approve(actor, request, code, status(1), 'approve')).rejects.toMatchObject({ response: { code: 'CONFLICT' } });
    await expect(service.read('missing')).rejects.toMatchObject({ response: { code: 'NOT_FOUND' } });
  });
});
