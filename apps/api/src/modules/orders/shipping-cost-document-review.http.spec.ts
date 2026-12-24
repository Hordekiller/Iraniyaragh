import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuthGuard } from '../auth/auth.guard';
import { AuthSessionException } from '../auth/auth-session.service';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuditLogService } from '../audit/audit-log.service';
import { ShippingCostDocumentReviewController } from './shipping-cost-document-review.controller';
import { ShippingCostDocumentReviewService } from './shipping-cost-document-review.service';
const base = { sessionId: 'session', tokenId: 'token', authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 600000) };
const principals: Record<string, AuthPrincipalContext> = {
  customer: { ...base, userId: 'customer', authenticationLevel: 'CUSTOMER_OTP', permissions: new Set<string>() },
  reader: { ...base, userId: 'reader', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipments.read']) },
  manager: { ...base, userId: 'manager', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipping.costs.attest']) },
  stale: { ...base, userId: 'stale', authenticationLevel: 'STAFF_MFA', authenticatedAt: new Date(Date.now() - 600000), permissions: new Set(['shipping.costs.attest']) },
};
const principalService = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const principal = authorization?.startsWith('Bearer ') ? principals[authorization.slice(7)] : undefined;
  if (!principal) throw new AuthSessionException('AUTH_SESSION_INVALID');
  return principal;
}) };
const service = { readCurrent:vi.fn(async()=>({data:{evidence:{revision:7,isCurrent:true},review:null}})), read: vi.fn(async () => ({ data: { measurement: {} } })), record: vi.fn(async () => ({ data: { measurement: {} } })) };
@Module({ imports: [ApiFoundationModule], controllers: [ShippingCostDocumentReviewController], providers: [
  { provide: ShippingCostDocumentReviewService, useValue: service }, { provide: AuthPrincipalService, useValue: principalService },
  { provide: APP_GUARD, useValue: new AuthGuard(principalService as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] })
class TestModule {}
describe('Independent cost documentary authorization', () => {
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
  function send(token?: string, method = 'GET') {
    return fetch(baseUrl + '/api/v1/orders/admin/order-1/shipping-measurements/1/document-review', {
      method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Idempotency-Key': 'fixture-key', 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
  }
  it('only fresh independent documentary reviewer can read private evidence; no caching',async()=>{
    expect((await send()).status).toBe(401);
    expect((await send('customer')).status).toBe(403);
    expect((await send('reader')).status).toBe(403);
    expect((await send('stale')).status).toBe(401);
    expect(service.read).not.toHaveBeenCalled();
    const ok=await send('manager');expect(ok.status).toBe(200);expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(service.read).toHaveBeenCalledWith('order-1','1');
  });
  it('write needs manager and fresh MFA, scoped to authenticated actor', async () => {
    expect((await send('reader','POST')).status).toBe(403);
    expect((await send('stale','POST')).status).toBe(401);
    expect(service.record).not.toHaveBeenCalled();
    expect((await send('manager','POST')).status).toBe(200);
    expect(service.record).toHaveBeenCalledWith('order-1','1', {}, expect.objectContaining({ actorId: 'manager', idempotencyKey: 'fixture-key' }));
  });
  it('current literal resolves latest privately without shipments.read permission; no write alias',async()=>{
    const path='/api/v1/orders/admin/order-1/shipping-measurements/current/document-review';
    const current=(token?:string,method='GET')=>fetch(baseUrl+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Idempotency-Key':'fixture-key','Content-Type':'application/json'},...(method==='POST'?{body:'{}'}:{})});
    expect((await current()).status).toBe(401);
    expect((await current('reader')).status).toBe(403);
    expect((await current('stale')).status).toBe(401);
    expect(service.readCurrent).not.toHaveBeenCalled();
    const response=await current('manager');expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({data:{evidence:{revision:7,isCurrent:true}}});
    expect(service.readCurrent).toHaveBeenCalledWith('order-1');
    expect(service.read).not.toHaveBeenCalled();
    expect((await current('manager','POST')).status).toBe(400);
    expect(service.record).not.toHaveBeenCalled();
  });
});
