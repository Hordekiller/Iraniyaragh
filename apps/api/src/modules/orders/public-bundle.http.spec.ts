import { Module, ValidationPipe, VersioningType, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthPrincipalContext, AuthPrincipalService } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { CartController } from './cart.controller';
import { PublicBundleCommitDto, PublicBundleReferenceDto } from './cart.dto';
import { CartService } from './cart.service';

Reflect.defineMetadata('design:paramtypes', [CartService], CartController);
Reflect.defineMetadata('design:paramtypes', [Object, PublicBundleReferenceDto], CartController.prototype, 'previewPublicBundle');
Reflect.defineMetadata('design:paramtypes', [Object, String, PublicBundleCommitDto], CartController.prototype, 'commitPublicBundle');

const customer: AuthPrincipalContext = {
  userId: 'bundle-test-customer', sessionId: 'test-session', tokenId: 'test-token',
  authenticationLevel: 'CUSTOMER_OTP', authenticatedAt: new Date(),
  accessExpiresAt: new Date(Date.now() + 600_000), permissions: new Set(),
};
let current = customer;
const principals = { resolveBearerToken: vi.fn(async (header?: string) => {
  if (header !== 'Bearer isolated-bundle-test') throw new AuthSessionException('AUTH_SESSION_INVALID');
  return current;
}) };
const service = {
  listPublicBundlesForUser: vi.fn().mockResolvedValue({ data: { items: [] } }),
  previewPublicBundleForUser: vi.fn().mockResolvedValue({ data: { previewKey: 'a'.repeat(64) } }),
  addPublicBundleForUser: vi.fn().mockResolvedValue({ data: { cart: { id: 'test-cart' } } }),
};

@Module({ imports: [ApiFoundationModule], controllers: [CartController], providers: [
  { provide: CartService, useValue: service },
  { provide: APP_GUARD, useValue: new AuthGuard(principals as unknown as AuthPrincipalService,
    { record: vi.fn() } as unknown as AuditLogService) },
] })
class BundleHttpTestModule {}

describe('Public bundle HTTP customer boundary', () => {
  let app: INestApplication;
  let origin: string;
  const reference = { promotionId: 'bundle-test', expectedVersion: 2 };
  const commit = { ...reference, previewKey: 'a'.repeat(64) };
  beforeAll(async () => {
    app = await NestFactory.create(BundleHttpTestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => { vi.clearAllMocks(); current = customer; });
  const request = (path: string, body?: unknown, auth = true, key?: string) => fetch(`${origin}/api/v1/cart/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer isolated-bundle-test' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  it.each([['public-bundles', undefined], ['public-bundle/preview', reference], ['public-bundle', commit]] as const)(
    'denies anonymous and staff access to %s before the service', async (path, body) => {
      expect((await request(path, body, false, 'key')).status).toBe(401);
      current = { ...customer, authenticationLevel: 'STAFF_MFA' };
      expect((await request(path, body, true, 'key')).status).toBe(403);
      for (const operation of Object.values(service)) expect(operation).not.toHaveBeenCalled();
    },
  );
  it('uses only authenticated ownership and no-store responses, and requires a mutation key', async () => {
    const offers = await request('public-bundles');
    expect(offers.status).toBe(200);
    expect(offers.headers.get('cache-control')).toBe('private, no-store');
    expect(await offers.json()).toEqual({ data: { items: [] } });
    const preview = await request('public-bundle/preview', reference);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toBe('private, no-store');
    expect((await request('public-bundle', commit)).status).toBe(400);
    const added = await request('public-bundle', commit, true, 'stable-test-key');
    expect(added.status).toBe(200);
    expect(added.headers.get('cache-control')).toBe('private, no-store');
    expect(service.listPublicBundlesForUser).toHaveBeenCalledWith(customer.userId);
    expect(service.previewPublicBundleForUser).toHaveBeenCalledWith(customer.userId, reference.promotionId, 2);
    expect(service.addPublicBundleForUser).toHaveBeenCalledExactlyOnceWith(customer.userId, reference.promotionId, 2, commit.previewKey, 'stable-test-key');
  });
  it.each([{ ...reference, customerId: 'other' }, { ...reference, price: '1' }, { ...reference, expectedVersion: 2147483648 },
    { ...reference, expectedVersion: '2' }, { ...reference, promotionId: ' bad' }, null])('rejects malformed preview body %j', async body => {
    expect((await request('public-bundle/preview', body)).status).toBe(400);
    expect(service.previewPublicBundleForUser).not.toHaveBeenCalled();
  });
  it.each([{ ...commit, items: [] }, { ...commit, previewKey: 'forged' }, { ...commit, userId: 'other' }])(
    'rejects client-owned commit parameters %j', async body => {
      expect((await request('public-bundle', body, true, 'test-key')).status).toBe(400);
      expect(service.addPublicBundleForUser).not.toHaveBeenCalled();
    },
  );
});
