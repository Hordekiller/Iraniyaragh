import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module, VersioningType, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { SupportChatImageCustomerController, SupportChatImageStaffController } from './support-chat-image.controller';
import { SupportChatImageService } from './support-chat-images';

const principal = (userId: string, authenticationLevel: 'CUSTOMER_OTP'|'STAFF_MFA', permissions: string[]): AuthPrincipalContext => ({
  userId, authenticationLevel, permissions: new Set(permissions), sessionId: 'synthetic-session', tokenId: 'synthetic-token',
  authenticatedAt: new Date(), accessExpiresAt: new Date(Date.now() + 600000),
});
const principals = {
  customer: principal('customer-a', 'CUSTOMER_OTP', ['customers.read']),
  staff: principal('operator-one', 'STAFF_MFA', ['customers.read']),
  stranger: principal('another-staff', 'STAFF_MFA', ['customers.read']),
  revoked: principal('operator-one', 'STAFF_MFA', []),
};
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const token = authorization?.replace('Bearer ', '') as keyof typeof principals;
  if (Object.hasOwn(principals, token)) return principals[token];
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
const row = { mime: 'image/jpeg', imageBase64: 'synthetic-only' };
const images = { append: vi.fn(async () => ({ hasImage: true })), ownerImage: vi.fn(async () => row), staffImage: vi.fn(async () => row) };
@Module({
  imports: [ApiFoundationModule],
  controllers: [SupportChatImageCustomerController, SupportChatImageStaffController],
  providers: [{ provide: SupportChatImageService, useValue: images },
    { provide: AuthPrincipalService, useValue: resolver },
    { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn(async () => undefined) } as unknown as AuditLogService) }],
})
class Harness {}

describe('private support image HTTP fence', () => {
  let app: INestApplication;
  let origin: string;
  const id = randomUUID();
  const thread = randomUUID();
  const customerPath = '/customers/me/support-chat/images';
  const staffPath = '/support-chat/admin/' + thread + '/images/' + id;
  const call = (path: string, token?: string, body?: unknown) => fetch(origin + '/api/v1' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  beforeAll(async () => {
    vi.stubEnv('SUPPORT_CHAT_ENABLED', 'true');
    vi.stubEnv('SUPPORT_CHAT_STAFF_OPERATOR_USER_IDS', 'operator-one,operator-two');
    app = await NestFactory.create(Harness, { logger: false });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); });

  it('denies anonymous and wrong-realm callers before private service access', async () => {
    expect((await call(customerPath + '/' + id)).status).toBe(401);
    expect((await call(customerPath, 'staff', {})).status).toBe(403);
    expect((await call(customerPath + '/' + id, 'staff')).status).toBe(403);
    expect((await call(staffPath, 'customer')).status).toBe(403);
    expect((await call(staffPath, 'revoked')).status).toBe(403);
    expect((await call(staffPath, 'stranger')).status).toBe(404);
    expect(images.append).not.toHaveBeenCalled();
    expect(images.ownerImage).not.toHaveBeenCalled();
    expect(images.staffImage).not.toHaveBeenCalled();
  });

  it('binds read and write to the live principal, rejects query injection and prevents caching', async () => {
    expect((await call(customerPath + '/' + id + '?customerId=other', 'customer')).status).toBe(400);
    expect((await call(customerPath + '?customerId=other', 'customer', {})).status).toBe(400);
    expect((await call(staffPath + '?ownerId=other', 'staff')).status).toBe(400);
    expect(images.append).not.toHaveBeenCalled();
    expect(images.ownerImage).not.toHaveBeenCalled();
    expect(images.staffImage).not.toHaveBeenCalled();
    for (const [p, token] of [[customerPath + '/' + id, 'customer'], [staffPath, 'staff']] as const) {
      const response = await call(p, token);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('x-robots-tag')).toContain('noindex');
      expect(await response.json()).toMatchObject({ data: row });
    }
    expect(images.ownerImage).toHaveBeenCalledWith('customer-a', id);
    expect(images.staffImage).toHaveBeenCalledWith('operator-one', thread, id);
    const body = { clientKey: randomUUID(), mime: 'image/jpeg', imageBase64: 'YWJj' };
    const response = await call(customerPath, 'customer', body);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(images.append).toHaveBeenCalledWith('customer-a', body);
  });
});
