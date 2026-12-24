import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuthGuard } from '../auth/auth.guard';
import { AuthSessionException } from '../auth/auth-session.service';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuditLogService } from '../audit/audit-log.service';
import { ShippingTariffDraftController } from './shipping-tariff-draft.controller';
import { ShippingTariffDraftService } from './shipping-tariff-draft.service';
const base = { sessionId: 'session', tokenId: 'token', authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 600000) };
const principals: Record<string, AuthPrincipalContext> = {
  customer: { ...base, userId: 'customer', authenticationLevel: 'CUSTOMER_OTP', permissions: new Set<string>() },
  reader: { ...base, userId: 'reader', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipping.tariffs.read']) },
  manager: { ...base, userId: 'manager', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipping.tariffs.manage']) },
  stale: { ...base, userId: 'stale', authenticationLevel: 'STAFF_MFA', authenticatedAt: new Date(Date.now() - 600000), permissions: new Set(['shipping.tariffs.manage']) },
};
const principalService = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const principal = authorization?.startsWith('Bearer ') ? principals[authorization.slice(7)] : undefined;
  if (!principal) throw new AuthSessionException('AUTH_SESSION_INVALID');
  return principal;
}) };
const service = { reference:vi.fn(async()=>({data:{reference:{methodCode:'post',approvalAvailable:false,quoteEligible:false}}})), list: vi.fn(async () => ({ data: { items: [] } })), read: vi.fn(async () => ({ data: { measurement: {} } })), draft: vi.fn(async () => ({ data: { measurement: {} } })) };
@Module({ imports: [ApiFoundationModule], controllers: [ShippingTariffDraftController], providers: [
  { provide: ShippingTariffDraftService, useValue: service }, { provide: AuthPrincipalService, useValue: principalService },
  { provide: APP_GUARD, useValue: new AuthGuard(principalService as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] })
class TestModule {}
describe('Staff tariff evidence authorization', () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let baseUrl: string;
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => app.close());
  function send(token?: string, detail = false, method = 'GET') {
    return fetch(baseUrl + '/api/v1/settings/admin/shipping-tariffs' + (detail ? '/1' : method === 'POST' ? '/draft' : '?methodCode=post'), {
      method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Idempotency-Key': 'fixture-key', 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
  }
  it('only shipment reader can list; no caching', async () => {
    expect((await send()).status).toBe(401);
    expect((await send('customer')).status).toBe(403);
    expect(service.list).not.toHaveBeenCalled();
    const res = await send('reader');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(service.list).toHaveBeenCalledTimes(1);
  });
  it('private receipt detail needs manager and fresh MFA', async () => {
    expect((await send('reader', true)).status).toBe(403);
    expect((await send('stale', true)).status).toBe(401);
    expect(service.read).not.toHaveBeenCalled();
    expect((await send('manager', true)).status).toBe(200);
  });
  it('write needs manager and fresh MFA, scoped to authenticated actor', async () => {
    expect((await send('reader', false, 'POST')).status).toBe(403);
    expect((await send('stale', false, 'POST')).status).toBe(401);
    expect(service.draft).not.toHaveBeenCalled();
    expect((await send('manager', false, 'POST')).status).toBe(200);
    expect(service.draft).toHaveBeenCalledWith({}, expect.objectContaining({ actorId: 'manager', idempotencyKey: 'fixture-key' }));
  });
  it('routes literal reference before parametric id and requires fresh manage permission',async()=>{
    const path='/api/v1/settings/admin/shipping-tariffs/reference?methodCode=post&packageCode=box&originProvinceId=a&originCityId=origin';
    const send=(token?:string)=>fetch(baseUrl+path,{headers:token?{Authorization:'Bearer '+token}:{}});
    expect((await send()).status).toBe(401);
    expect((await send('reader')).status).toBe(403);
    expect((await send('stale')).status).toBe(401);
    expect(service.reference).not.toHaveBeenCalled();
    const response=await send('manager');expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({data:{reference:{approvalAvailable:false,quoteEligible:false}}});
    expect(service.reference).toHaveBeenCalledWith({methodCode:'post',packageCode:'box',originProvinceId:'a',originCityId:'origin'});
    expect(service.read).not.toHaveBeenCalled();
  });
  it('has no approval or retirement command', async () => {
    for(const action of ['approve','retire']) {
      const r=await fetch(baseUrl+'/api/v1/settings/admin/shipping-tariffs/'+action,{method:'POST',headers:{Authorization:'Bearer manager','Content-Type':'application/json'},body:'{}'});
      expect(r.status).toBe(404);
    }
    expect(service.draft).not.toHaveBeenCalled();
  });
});
