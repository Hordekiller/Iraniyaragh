import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory, type INestApplication } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import type { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { InventoryCostPolicyController } from './inventory-cost-policy.controller';
import { InventoryCostPolicyService } from './inventory-cost-policy.service';

const principal = (level: 'CUSTOMER_OTP' | 'STAFF_MFA', permissions: string[], stale = false): AuthPrincipalContext => ({
  userId: 'operator', sessionId: 'test-session', tokenId: 'test-token', authenticationLevel: level, permissions: new Set(permissions),
  authenticatedAt: new Date(Date.now() - (stale ? 600000 : 1000)), accessExpiresAt: new Date(Date.now() + 600000),
});
const coveragePermissions = ['settings.manage', 'reports.read', 'inventory.read', 'pricing.read'];
const principals = { staff: principal('STAFF_MFA', ['settings.manage']), stale: principal('STAFF_MFA', ['settings.manage'], true),
  coverageStaff: principal('STAFF_MFA', coveragePermissions),
  missingReports: principal('STAFF_MFA', coveragePermissions.filter(p => p !== 'reports.read')),
  missingInventory: principal('STAFF_MFA', coveragePermissions.filter(p => p !== 'inventory.read')),
  missingPricing: principal('STAFF_MFA', coveragePermissions.filter(p => p !== 'pricing.read')),
  missingSettings: principal('STAFF_MFA', coveragePermissions.filter(p => p !== 'settings.manage')),
  customer: principal('CUSTOMER_OTP', ['settings.manage']), unprivileged: principal('STAFF_MFA', []) };
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const token = authorization?.replace('Bearer ', '') as keyof typeof principals;
  if (token in principals) return principals[token];
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
// The coverage handler calls the real service: mock only its database snapshot
// and audit dependency. A denied request must not reach a database transaction.
const coverageTx = { inventoryBalance: {
  findMany: vi.fn(async () => [{ id: 'balance', warehouseId: 'wh', locationId: 'loc', variantId: 'var', onHand: 3,
    location: { code: 'shelf' }, variant: { sku: 'sku', inventoryUnit: 'PIECE', product: { name: 'Fixture' } } }]),
  findUnique: vi.fn(async () => null),
} };
const coverageDb = { $transaction: vi.fn(async (work: (tx: typeof coverageTx) => Promise<unknown>) => work(coverageTx)) };
const coverageAudit = { record: vi.fn() };
const coverageService = new InventoryCostPolicyService(coverageDb as unknown as PrismaService, coverageAudit as unknown as AuditLogService);
const service = { read: vi.fn(async () => ({ policy: null, valuationEnabled: false, activationGate: 'COST_LEDGER_ACCEPTANCE_REQUIRED', missingCostTreatment: 'REQUIRE_EVIDENCE' })), revise: vi.fn(async () => ({ policy: { id: 'revision-test', version: 1, method: null }, valuationEnabled: false })), posting: vi.fn(async () => ({state:'DISABLED',posted:null,approval:null})), history: vi.fn(async () => ({ items: [], latestSequence: null })), coverage: vi.fn(coverageService.coverage.bind(coverageService)) };
@Module({ imports: [ApiFoundationModule], controllers: [InventoryCostPolicyController], providers: [
  { provide: InventoryCostPolicyService, useValue: service }, { provide: AuthPrincipalService, useValue: resolver },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] }) class TestModule {}

describe('Inventory cost configuration authoritative HTTP guards', () => {
  let app: INestApplication; let origin: string;
  const input = { method: null, expectedVersion: null, reason: 'انتخاب بعد از بررسی' };
  const call = (method: 'GET' | 'PUT', token?: string, body: unknown = input, key = 'test-key') => fetch(`${origin}/api/v1/settings/admin/inventory-cost-policy`, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: method === 'PUT' ? JSON.stringify(body) : undefined,
  });
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false }); app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks()); afterAll(async () => app.close());
  it('denies anonymous/customer/missing current permission on every action', async () => {
    for (const method of ['GET', 'PUT'] as const) {
      expect((await call(method)).status).toBe(401);
      expect((await call(method, 'customer')).status).toBe(403);
      expect((await call(method, 'unprivileged')).status).toBe(403);
    }
    expect(service.read).not.toHaveBeenCalled(); expect(service.revise).not.toHaveBeenCalled();
  });
  it('allows safe stale-session reads but requires fresh MFA for policy revision', async () => {
    expect(await (await call('GET', 'stale')).json()).toEqual({ data: { policy: null, valuationEnabled: false, activationGate: 'COST_LEDGER_ACCEPTANCE_REQUIRED', missingCostTreatment: 'REQUIRE_EVIDENCE' } });
    expect((await call('PUT', 'stale')).status).toBe(401); expect(service.revise).not.toHaveBeenCalled();
    expect((await call('PUT', 'staff')).status).toBe(200);
    expect(service.revise).toHaveBeenCalledWith('operator', expect.any(String), input, 'test-key');
  });
  it.each([{ actorId: 'spoof' }, { version: 100 }, { requestId: 'spoof' }, { valuationEnabled: true }, { isActive: true }, { openingCost: '0' }, { method: 'DEFAULT' }, { method: undefined }, { expectedVersion: undefined }, { expectedVersion: 0 }, { reason: '' }])('rejects undeclared/missing/invalid fields before mutation', async patch => {
    expect((await call('PUT', 'staff', { ...input, ...patch })).status).toBe(400); expect(service.revise).not.toHaveBeenCalled();
  });
  it('posting route requires fresh staff MFA and passes principal/body to authoritative service', async () => {
    const body={warehouseId:'warehouse',locationId:'location',variantId:'variant',openingStocktakeItemId:'count',historyVerified:true};
    const post=(token?:string)=>fetch(`${origin}/api/v1/settings/admin/inventory-cost-policy/posting`,{
      method:'POST',headers:{...(token?{authorization:`Bearer ${token}`}:{}),'content-type':'application/json'},body:JSON.stringify(body),
    });
    expect((await post()).status).toBe(401);
    expect((await post('customer')).status).toBe(403);
    expect((await post('stale')).status).toBe(401);
    expect(service.posting).not.toHaveBeenCalled();
    expect((await post('staff')).status).toBe(200);
    expect(service.posting).toHaveBeenCalledWith(principals.staff,body,expect.any(String));
  });
  it('protects the scoped history response with fresh staff MFA and no-store caching', async () => {
    const query='warehouseId=wh&locationId=loc&variantId=v&beforeSequence=2';
    const get=(token?:string)=>fetch(`${origin}/api/v1/settings/admin/inventory-cost-policy/posting-history?${query}`,{
      headers:token?{authorization:`Bearer ${token}`}:{},
    });
    expect((await get()).status).toBe(401);
    expect((await get('customer')).status).toBe(403);
    expect((await get('unprivileged')).status).toBe(403);
    expect((await get('stale')).status).toBe(401);
    expect(service.history).not.toHaveBeenCalled();
    const res=await get('staff'); expect(res.status).toBe(200); expect(res.headers.get('cache-control')).toBe('no-store');
    expect(service.history).toHaveBeenCalledWith(principals.staff,{warehouseId:'wh',locationId:'loc',variantId:'v',beforeSequence:'2'});
  });
  it('protects the cost coverage endpoint with fresh staff MFA and no-store', async () => {
    const get = (token?: string) => fetch(`${origin}/api/v1/settings/admin/inventory-cost-policy/coverage?warehouseId=wh&variantId=var`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    expect((await get()).status).toBe(401);
    expect((await get('customer')).status).toBe(403);
    expect((await get('unprivileged')).status).toBe(403);
    expect((await get('stale')).status).toBe(401);
    expect(service.coverage).not.toHaveBeenCalled();
    for (const token of ['staff', 'missingReports', 'missingInventory', 'missingPricing', 'missingSettings']) {
      expect((await get(token)).status).toBe(403);
    }
    expect(coverageDb.$transaction).not.toHaveBeenCalled();
    const response = await get('coverageStaff');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(service.coverage).toHaveBeenCalledWith(principals.coverageStaff, { warehouseId: 'wh', variantId: 'var' }, expect.any(String));
    expect(coverageDb.$transaction).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({ data: { valuationEnabled: false, items: [{
      status: 'EVIDENCE_REQUIRED', onHand: 3, knownQuantity: 0, unvaluedQuantity: 3,
      remainingIrr: null, method: null, policyVersion: null,
    }] } });
    expect(coverageAudit.record).not.toHaveBeenCalled();
  });
  it('fails closed with a redacted error when the authorized coverage snapshot is unavailable', async () => {
    coverageDb.$transaction.mockRejectedValueOnce(new Error('private ledger connection failure'));
    const response = await fetch(`${origin}/api/v1/settings/admin/inventory-cost-policy/coverage?warehouseId=wh`, {
      headers: { authorization: 'Bearer coverageStaff' },
    });
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ code: 'INVENTORY_COST_POLICY_UNAVAILABLE' });
    expect(JSON.stringify(body)).not.toContain('private ledger connection failure');
    expect(coverageDb.$transaction).toHaveBeenCalledTimes(1);
    expect(coverageAudit.record).not.toHaveBeenCalled();
  });
  it('requires a bounded idempotency header', async () => {
    expect((await call('PUT', 'staff', input, '')).status).toBe(400);
    expect((await call('PUT', 'staff', input, 'x'.repeat(129))).status).toBe(400);
    expect(service.revise).not.toHaveBeenCalled();
  });
});
