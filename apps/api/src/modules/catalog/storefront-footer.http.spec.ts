import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory, type INestApplication } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { StorefrontContactsController } from './storefront-contacts.controller';
import { StorefrontContactsService, validateIdentityUpdate } from './storefront-contacts.service';
import { StorefrontFooterController } from './storefront-footer.controller';
import { StorefrontFooterService, validateFooterUpdate } from './storefront-footer.service';
import { defaultStorefrontFooter, defaultStorefrontIdentity } from '@iranyaragh/contracts/storefront-footer.cjs';

const principal = (level: 'CUSTOMER_OTP' | 'STAFF_MFA', permissions: string[], stale = false): AuthPrincipalContext => ({
  userId: 'operator', sessionId: 'session', tokenId: 'token', authenticationLevel: level, permissions: new Set(permissions),
  authenticatedAt: new Date(Date.now() - (stale ? 600000 : 1000)), accessExpiresAt: new Date(Date.now() + 600000),
});
const principals = { staff: principal('STAFF_MFA', ['settings.manage']), stale: principal('STAFF_MFA', ['settings.manage'], true), customer: principal('CUSTOMER_OTP', ['settings.manage']), reader: principal('STAFF_MFA', []) };
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const token = authorization?.replace('Bearer ', '') as keyof typeof principals;
  if (token in principals) return principals[token];
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
const service = { readPublic: vi.fn(async () => ({ ...defaultStorefrontFooter(), identity: defaultStorefrontIdentity() })), readAdmin: vi.fn(async () => ({ ...defaultStorefrontFooter(), version: 0, updatedAt: null })), update: vi.fn(async (_actor: string, _request: string, raw: unknown) => ({ ...validateFooterUpdate(raw), version: 1, updatedAt: null })) };
const identityService = { updateIdentity: vi.fn(async (_actor: string, _request: string, raw: unknown) => ({ identity: validateIdentityUpdate(raw).identity ?? defaultStorefrontIdentity(), version: 1, updatedAt: null })) };
@Module({ imports: [ApiFoundationModule], controllers: [StorefrontFooterController, StorefrontContactsController], providers: [
  { provide: StorefrontContactsService, useValue: identityService },
  { provide: StorefrontFooterService, useValue: service }, { provide: AuthPrincipalService, useValue: resolver },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] })
class TestModule {}

describe('footer settings HTTP security and contract', () => {
  let app: INestApplication; let origin: string;
  const body = { expectedVersion: 0, ...defaultStorefrontFooter() };
  const call = (method: 'GET' | 'PUT', suffix: '' | '/admin', token?: string, input: unknown = body, key = 'homepage-key') => fetch(`${origin}/api/v1/catalog/storefront-footer${suffix}`, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: method === 'PUT' ? JSON.stringify(input) : undefined,
  });
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false }); app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => app.close());

  it('allows a safe public projection and enforces STAFF_MFA plus settings.manage on admin routes', async () => {
    const publicResponse = await call('GET', '');
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.headers.get('cache-control')).toContain('max-age=30');
    expect(await publicResponse.json()).toEqual({ data: { ...defaultStorefrontFooter(), identity: defaultStorefrontIdentity() } });
    expect((await call('GET', '/admin')).status).toBe(401);
    expect((await call('GET', '/admin', 'customer')).status).toBe(403);
    expect((await call('GET', '/admin', 'reader')).status).toBe(403);
    expect((await call('GET', '/admin', 'staff')).headers.get('cache-control')).toBe('no-store');
    expect((await call('PUT', '/admin')).status).toBe(401);
    expect((await call('PUT', '/admin', 'customer')).status).toBe(403);
    expect((await call('PUT', '/admin', 'reader')).status).toBe(403);
    expect(service.update).not.toHaveBeenCalled();
  });

  it('requires fresh MFA and a valid bounded section contract for writes', async () => {
    expect((await call('PUT', '/admin', 'stale')).status).toBe(401);
    expect((await call('PUT', '/admin', 'staff')).status).toBe(200);
    expect(service.update).toHaveBeenCalledWith('operator', expect.any(String), body);
    for (const invalid of [
      { ...body, quickLinks: [] },
      { ...body, actorId: 'spoofed' },
      { ...body, iosInstall: { enabled: true, label: 'نصب', url: 'https://evil.test' } },
      { ...body, directions: { ...body.directions, html: '<script></script>' } },
      { ...body, directions: { label: 'نقشه', url: 'https://evil.test/map', enabled: true } },
      { ...body, androidApps: body.androidApps.map(item => item.provider === 'myket' ? { ...item, enabled: true, url: 'https://myket.ir/app/wrong' } : item) },
      { ...body, androidApps: body.androidApps.map(item => item.provider === 'googlePlay' ? { ...item, enabled: true, url: 'https://play.google.com/store/apps/details?id=com.other' } : item) },
    ]) expect((await call('PUT', '/admin', 'staff', invalid)).status).toBe(400);
  });
  it('protects dedicated identity publication and rejects attempts to mutate contact settings', async () => {
    const copy = { footerTagline: 'متن آزمایشی', organizationDescription: 'توضیح آزمایشی' };
    const command = (token?: string, input: unknown = { expectedVersion: 0, identity: copy }) => fetch(origin + '/api/v1/catalog/storefront-contacts/admin/identity', {
      method: 'PUT', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', 'idempotency-key': 'identity-test' }, body: JSON.stringify(input),
    });
    for (const [token, status] of [[undefined, 401], ['customer', 403], ['reader', 403], ['stale', 401]] as const) expect((await command(token)).status).toBe(status);
    expect(identityService.updateIdentity).not.toHaveBeenCalled();
    const accepted = await command('staff');
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get('cache-control')).toBe('no-store');
    expect(await accepted.json()).toEqual({ data: { config: { identity: copy, version: 1, updatedAt: null } } });
    expect(identityService.updateIdentity).toHaveBeenCalledWith('operator', expect.any(String), { expectedVersion: 0, identity: copy });
    expect((await command('staff', { expectedVersion: 0, identity: copy, links: [] })).status).toBe(400);
    expect((await command('staff', { expectedVersion: 0, identity: null })).status).toBe(200);
  });

});
