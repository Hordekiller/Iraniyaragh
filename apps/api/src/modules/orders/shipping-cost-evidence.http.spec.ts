import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuthGuard } from '../auth/auth.guard';
import { AuthSessionException } from '../auth/auth-session.service';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuditLogService } from '../audit/audit-log.service';
import { ShippingCostEvidenceController } from './shipping-cost-evidence.controller';
import { ShippingCostEvidenceService } from './shipping-cost-evidence.service';
const base = { sessionId: 'session', tokenId: 'token', authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 600000) };
const principals: Record<string, AuthPrincipalContext> = {
  customer: { ...base, userId: 'customer', authenticationLevel: 'CUSTOMER_OTP', permissions: new Set<string>() },
  reader: { ...base, userId: 'reader', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipments.read']) },
  manager: { ...base, userId: 'manager', authenticationLevel: 'STAFF_MFA', permissions: new Set(['shipments.manage']) },
  stale: { ...base, userId: 'stale', authenticationLevel: 'STAFF_MFA', authenticatedAt: new Date(Date.now() - 600000), permissions: new Set(['shipments.manage']) },
};
const principalService = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const principal = authorization?.startsWith('Bearer ') ? principals[authorization.slice(7)] : undefined;
  if (!principal) throw new AuthSessionException('AUTH_SESSION_INVALID');
  return principal;
}) };
const service = { list: vi.fn(async () => ({ data: { items: [] } })), read: vi.fn(async () => ({ data: { measurement: {} } })), record: vi.fn(async () => ({ data: { measurement: {} } })) };
@Module({ imports: [ApiFoundationModule], controllers: [ShippingCostEvidenceController], providers: [
  { provide: ShippingCostEvidenceService, useValue: service }, { provide: AuthPrincipalService, useValue: principalService },
  { provide: APP_GUARD, useValue: new AuthGuard(principalService as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] })
class TestModule {}
describe('Staff measurement authorization', () => {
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
    return fetch(baseUrl + '/api/v1/orders/admin/order-1/shipping-measurements' + (detail ? '/1' : ''), {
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
    expect(service.record).not.toHaveBeenCalled();
    expect((await send('manager', false, 'POST')).status).toBe(200);
    expect(service.record).toHaveBeenCalledWith('order-1', {}, expect.objectContaining({ actorId: 'manager', idempotencyKey: 'fixture-key' }));
  });
});
