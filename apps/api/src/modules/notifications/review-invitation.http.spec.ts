import 'reflect-metadata';
import { Module, VersioningType, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';

const principal = (userId: string, authenticationLevel: 'CUSTOMER_OTP' | 'STAFF_MFA'): AuthPrincipalContext => ({
  userId, sessionId: 'fixture-session', tokenId: 'fixture-token', authenticationLevel, permissions: new Set(),
  authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 60_000),
});
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  if (authorization === 'Bearer customer') return principal('customer-user', 'CUSTOMER_OTP');
  if (authorization === 'Bearer staff') return principal('staff-user', 'STAFF_MFA');
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
const response = { consentVersion: '20261227-v1', available: true, enabled: false, newsletterGeneration: 2, generation: 1 };
const service = { reviewInvitationPreference: vi.fn(async () => response), updateReviewInvitation: vi.fn(async () => ({ ...response, enabled: true })) };
@Module({ imports: [ApiFoundationModule], controllers: [NewsletterController], providers: [
  { provide: NewsletterService, useValue: service }, { provide: AuthPrincipalService, useValue: resolver },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) },
] })
class TestModule {}

describe('review invitation HTTP boundaries', () => {
  let app: INestApplication;
  let origin: string;
  const call = (method: string, token?: string, body?: unknown) => fetch(origin + '/api/v1/notifications/newsletter/review-invitations', {
    method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json', 'idempotency-key': 'fixture-key' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false }); app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' }); await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => app.close());
  const input = { enabled: true, consentVersion: '20261227-v1', expectedGeneration: 1, expectedNewsletterGeneration: 2 };
  it('requires a live customer principal, returns no-store, and derives identity only from session', async () => {
    for (const method of ['GET', 'PUT']) {
      expect((await call(method, undefined, method === 'PUT' ? input : undefined)).status).toBe(401);
      expect((await call(method, 'staff', method === 'PUT' ? input : undefined)).status).toBe(403);
    }
    expect(service.reviewInvitationPreference).not.toHaveBeenCalled();
    expect(service.updateReviewInvitation).not.toHaveBeenCalled();
    const get = await call('GET', 'customer');
    expect(get.status).toBe(200); expect(get.headers.get('cache-control')).toBe('private, no-store');
    expect(service.reviewInvitationPreference).toHaveBeenCalledWith('customer-user');
    const put = await call('PUT', 'customer', input);
    expect(put.status).toBe(200); expect(put.headers.get('cache-control')).toBe('private, no-store');
    expect(service.updateReviewInvitation).toHaveBeenCalledWith('customer-user', input, 'fixture-key');
  });
  it('rejects client-supplied identity, provider, out-of-range or ill-typed options', async () => {
    for (const extra of [{ userId: 'other' }, { orderId: 'o' }, { provider: 'manual' }, { enabled: 'true' },
      { expectedGeneration: -1 }, { expectedNewsletterGeneration: 2147483648 }, { consentVersion: '' }]) {
      expect((await call('PUT', 'customer', { ...input, ...extra })).status).toBe(400);
    }
    expect(service.updateReviewInvitation).not.toHaveBeenCalled();
  });
});
