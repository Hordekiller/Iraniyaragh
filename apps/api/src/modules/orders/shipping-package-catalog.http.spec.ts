import 'reflect-metadata';
import { Module, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory, type INestApplication } from '@nestjs/core';
import { createApiDocument } from '../../swagger';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService, type AuthPrincipalContext } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { ShippingPackageCatalogController } from './shipping-package-catalog.controller';
import { ShippingPackageCatalogService } from './shipping-package-catalog.service';

const principal = (level: 'CUSTOMER_OTP' | 'STAFF_MFA', permissions: string[], stale = false): AuthPrincipalContext => ({
  userId: 'operator', sessionId: 'test-session', tokenId: 'test-token', authenticationLevel: level, permissions: new Set(permissions),
  authenticatedAt: new Date(Date.now() - (stale ? 600000 : 1000)), accessExpiresAt: new Date(Date.now() + 600000),
});
const principals = {
  reader: principal('STAFF_MFA', ['shipping.packages.read']),
  drafter: principal('STAFF_MFA', ['shipping.packages.manage']),
  approver: principal('STAFF_MFA', ['shipping.packages.approve']),
  stale: principal('STAFF_MFA', ['shipping.packages.read', 'shipping.packages.manage', 'shipping.packages.approve'], true),
  customer: principal('CUSTOMER_OTP', ['shipping.packages.read', 'shipping.packages.manage', 'shipping.packages.approve']),
};
const resolver = { resolveBearerToken: vi.fn(async (authorization?: string) => {
  const token = authorization?.replace('Bearer ', '') as keyof typeof principals;
  if (Object.hasOwn(principals, token)) return principals[token];
  throw new AuthSessionException('AUTH_SESSION_INVALID');
}) };
const code = 'carton-test';
const requestId = 'package-http-contract';
const draftBody = { expectedRevision: null, reason: 'Measured fixture', title: 'Carton', emptyWeightGrams: 100,
  innerLengthMm: 200, innerWidthMm: 100, innerHeightMm: 100, outerLengthMm: 210, outerWidthMm: 110, outerHeightMm: 110,
  maxGrossWeightGrams: 1000, allowedClasses: ['STANDARD'], protectsFragile: false,
  costRial: null, costEvidenceReference: null, measuredAt: '2026-01-01T10:00:00Z' };
const transitionBody = { expectedRevision: 1, reason: 'Reviewed fixture evidence' };
const record = { code, revision: 1, status: 'DRAFT', quoteEligible: false };
const detail = { ...record, evidenceTracked: true, costEvidenceReference: null, recordedReason: 'Measured fixture', recordedActorId: 'operator' };
const service = {
  list: vi.fn(async () => ({ items: [record], nextAfterCode: null })),
  read: vi.fn(async () => detail),
  draft: vi.fn(async () => record),
  approve: vi.fn(async () => ({ ...record, revision: 2, status: 'APPROVED' })),
  retire: vi.fn(async () => ({ ...record, revision: 2, status: 'RETIRED' })),
};
const audit = { record: vi.fn(async () => undefined) };
@Module({ imports: [ApiFoundationModule], controllers: [ShippingPackageCatalogController], providers: [
  { provide: ShippingPackageCatalogService, useValue: service },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, audit as unknown as AuditLogService) },
] })
class TestModule {}

describe('shipping package catalog protected HTTP contract', () => {
  let app: INestApplication; let origin: string;
  const root = '/api/v1/settings/admin/shipping-packages';
  const actions = [
    { action: 'draft', method: 'PUT', token: 'drafter', wrong: 'approver', body: draftBody, result: record },
    { action: 'approve', method: 'POST', token: 'approver', wrong: 'drafter', body: transitionBody, result: { ...record, revision: 2, status: 'APPROVED' } },
    { action: 'retire', method: 'POST', token: 'approver', wrong: 'drafter', body: transitionBody, result: { ...record, revision: 2, status: 'RETIRED' } },
  ] as const;
  const call = (path: string, method: string, token?: string, body?: unknown, key?: string) => fetch(origin + root + path, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json',
      ...(key ? { 'idempotency-key': key } : {}), 'x-request-id': requestId },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => app?.close());

  it('only serves staff read permission, dispatches cursor and code, and returns private no-store responses', async () => {
    for (const path of ['', '/' + code]) {
      expect((await call(path, 'GET')).status).toBe(401);
      expect((await call(path, 'GET', 'customer')).status).toBe(403);
      expect((await call(path, 'GET', 'drafter')).status).toBe(403);
    }
    expect(service.list).not.toHaveBeenCalled(); expect(service.read).not.toHaveBeenCalled();
    const list = await call('?afterCode=carton-a&limit=5', 'GET', 'reader');
    expect(list.status).toBe(200); expect(list.headers.get('cache-control')).toContain('no-store');
    expect(await list.json()).toEqual({ data: { items: [record], nextAfterCode: null } });
    expect(service.list).toHaveBeenCalledExactlyOnceWith({ afterCode: 'carton-a', limit: '5' });
    const read = await call('/' + code, 'GET', 'stale');
    expect(read.status).toBe(200); expect(read.headers.get('cache-control')).toContain('no-store');
    expect(await read.json()).toEqual({ data: { package: detail } });
    expect(service.read).toHaveBeenCalledExactlyOnceWith(code);
  });

  it.each(actions)('enforces access and fresh MFA on $action before dispatch, validates key and passes authenticated actor and body', async ({ action, method, token, wrong, body, result }) => {
    const path = `/${code}/${action}`;
    expect((await call(path, method, undefined, body, 'key')).status).toBe(401);
    expect((await call(path, method, 'customer', body, 'key')).status).toBe(403);
    expect((await call(path, method, 'reader', body, 'key')).status).toBe(403);
    expect((await call(path, method, wrong, body, 'key')).status).toBe(403);
    expect((await call(path, method, 'stale', body, 'key')).status).toBe(401);
    expect((await call(path, method, token, body)).status).toBe(400);
    expect((await call(path, method, token, body, 'x'.repeat(129))).status).toBe(400);
    for (const operation of [service.draft, service.approve, service.retire]) expect(operation).not.toHaveBeenCalled();
    const response = await call(path, method, token, body, ' key ');
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ data: { package: result } });
    expect(service[action]).toHaveBeenCalledExactlyOnceWith('operator', requestId, code, body, 'key');
    for (const other of actions.filter(item => item.action !== action)) expect(service[other.action]).not.toHaveBeenCalled();
  });

  it('preserves the published request/response and error schemas for every package operation', async () => {
    const published = JSON.parse(readFileSync(join(__dirname, '../../../openapi.json'), 'utf8'));
    const docsApp = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
    const generated = createApiDocument(docsApp);
    await docsApp.close();
    const prefix = '/settings/admin/shipping-packages';
    for (const [path, methods] of Object.entries(generated.paths)) {
      if (!path.includes(prefix)) continue;
      const canonical = path.slice(path.indexOf(prefix));
      expect(methods).toEqual(published.paths[canonical]);
    }
    expect(Object.keys(generated.paths).filter(path => path.includes(prefix))).toHaveLength(5);
  });
});
