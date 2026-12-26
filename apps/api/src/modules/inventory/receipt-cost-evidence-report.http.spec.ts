import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory, type INestApplication } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { ReceiptCostEvidenceReportController } from './receipt-cost-evidence-report.controller';
import { ReceiptCostEvidenceReportService } from './receipt-cost-evidence-report.service';

const all = ['reports.read', 'inventory.read', 'pricing.read'];
const principal = (level: 'CUSTOMER_OTP' | 'STAFF_MFA', permissions: string[]): AuthPrincipalContext => ({
  userId: 'operator', sessionId: 'test-session', tokenId: 'test-token', authenticationLevel: level,
  permissions: new Set(permissions), authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 60_000),
});
const principals = {
  staff: principal('STAFF_MFA', all), customer: principal('CUSTOMER_OTP', all),
  noreports: principal('STAFF_MFA', ['inventory.read', 'pricing.read']),
  noinventory: principal('STAFF_MFA', ['reports.read', 'pricing.read']),
  nopricing: principal('STAFF_MFA', ['inventory.read', 'reports.read']),
};
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const token = authorization?.replace('Bearer ', '') as keyof typeof principals;
  if (Object.hasOwn(principals, token)) return principals[token];
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
const findMany = vi.fn(async () => []);
const tx = { inventoryMovement: { findMany }, inventoryBalance: { findUnique: async () => null }, inventoryCostPolicyRevision: { findFirst: async () => null } };
const transaction = vi.fn(async (read: (client: typeof tx) => Promise<unknown>) => read(tx));
@Module({ imports: [ApiFoundationModule], controllers: [ReceiptCostEvidenceReportController], providers: [
  ReceiptCostEvidenceReportService, { provide: PrismaService, useValue: { $transaction: transaction } },
  { provide: AuthPrincipalService, useValue: resolver },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] }) class TestModule {}

describe('Receipt cost evidence HTTP boundary', () => {
  let app: INestApplication; let origin: string;
  const query = { warehouseId: 'warehouse-1', variantId: 'variant-1', locationId: 'location-1',
    from: '2026-01-01T00:00:00.000Z', toExclusive: '2026-01-02T00:00:00.000Z', offset: '0', limit: '1' };
  const call = (token?: string, params = new URLSearchParams(query)) => fetch(
    origin + '/api/v1/inventory/receipt-cost-evidence?' + params,
    { headers: token ? { authorization: 'Bearer ' + token } : {} },
  );
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks()); afterAll(async () => app.close());
  it('requires current staff MFA and each of three permissions before any transaction', async () => {
    expect((await call()).status).toBe(401);
    for (const key of ['customer', 'noreports', 'noinventory', 'nopricing']) expect((await call(key)).status).toBe(403);
    expect(transaction).not.toHaveBeenCalled(); expect(findMany).not.toHaveBeenCalled();
  });
  it('reads a bounded repeatable-read page, no-store, with valuation disabled', async () => {
    const response = await call('staff');
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ data: { valuationEnabled: false, currentCostBlockers: ['POSTING_CONTROLS_REQUIRED', 'METHOD_REQUIRED', 'BALANCE_REQUIRED', 'OPENING_REQUIRED'], source: 'INVENTORY_MOVEMENT_RECEIPT_EVIDENCE',
      scope: { warehouseId: query.warehouseId, variantId: query.variantId, locationId: query.locationId,
        from: query.from, toExclusive: query.toExclusive }, offset: 0, limit: 1, hasMore: false,
      recordedPageCount: 0, evidenceRequiredPageCount: 0, items: [] } });
    expect(transaction).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead', timeout: 5000, maxWait: 2000 });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 2 }));
  });
  it('defaults paging and allows an omitted location without broadening the mandatory warehouse and variant', async () => {
    const params = new URLSearchParams(query); params.delete('locationId'); params.delete('offset'); params.delete('limit');
    const response = await call('staff', params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { scope: { warehouseId: query.warehouseId,
      variantId: query.variantId, locationId: null }, offset: 0, limit: 50 } });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 51 }));
  });
  it('service rejects noncanonical raw inputs from internal callers before a transaction', async () => {
    const service = app.get(ReceiptCostEvidenceReportService);
    for (const patch of [{ limit: '01' }, { offset: '01' },
      { from: '2026-02-30T00:00:00.000Z', toExclusive: '2026-03-05T00:00:00.000Z' },
      { from: '2026-02-20T00:00:00.000Z', toExclusive: '2026-02-30T00:00:00.000Z' }]) {
      await expect(service.read(principals.staff, { ...query, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    expect(transaction).not.toHaveBeenCalled();
  });
  const invalid = [
    ['warehouseId', ''], ['warehouseId', 'warehouse-1\n'], ['limit', '101'], ['limit', '01'],
    ['offset', '-1'], ['offset', '50001'], ['offset', ''], ['from', '2026-02-30T00:00:00.000Z'],
    ['from', '2026-01-03T00:00:00.000Z'], ['toExclusive', '2026-03-01T00:00:00.000Z'],
    ['valuationEnabled', 'true'], ['variantId', '*'], ['from', '2026-01-01'],
  ];
  it.each(invalid)('rejects invalid %s before transaction', async (key, value) => {
    const params = new URLSearchParams(query); params.set(key, value);
    expect((await call('staff', params)).status).toBe(400); expect(transaction).not.toHaveBeenCalled();
  });
  it('rejects missing and repeated scope inputs', async () => {
    const missing = new URLSearchParams(query); missing.delete('variantId');
    const repeated = new URLSearchParams(query); repeated.append('warehouseId', 'other');
    expect((await call('staff', missing)).status).toBe(400);
    expect((await call('staff', repeated)).status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });
  it('returns sanitized service failure without disclosing database details', async () => {
    transaction.mockRejectedValueOnce(new Error('private supplier test fixture'));
    const response = await call('staff');
    expect(response.status).toBe(503); expect(await response.text()).not.toContain('private supplier test fixture');
  });
});
