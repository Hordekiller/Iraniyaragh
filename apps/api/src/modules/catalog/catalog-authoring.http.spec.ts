import 'reflect-metadata';
import { Module, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory, type INestApplication } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { CategoryCreateDto, CategoryUpdateDto, CategoryGuideQueryDto, AdminProductListQueryDto, ProductListQueryDto, ProductVariantAttributesUpdateDto } from './catalog.dto';
import { CatalogImportService } from './catalog-import.service';

// Guard/validation boundary unit test. Real mutations and browser flows are
// separately exercised against PostgreSQL and the complete running stack.
const domain = {
  getCategorySeo: vi.fn(),
  categoryGuideOptions: vi.fn(async () => ({ data: { items: [], hasMore: false } })),
  updateCategory: vi.fn(async () => ({ data: { category: {} } })),
  createCategory: vi.fn(async () => ({ data: { category: {} } })),
  updateVariantAttributes: vi.fn(async () => ({ data: { variant: { id: 'variant-1' } } })), listAdminProducts: vi.fn(async () => ({ data: { items: [], meta: { page: 1, total: 0, pages: 0, perPage: 25 }, logisticsSummary: { filter: 'MISSING_PACKING', matchingVariantCount: 0 } } })), listPublicProducts: vi.fn(async () => ({ data: { items: [], meta: { page: 1, total: 0, pages: 0, perPage: 25 } } })) };
const resolver = { resolveBearerToken: vi.fn(async (header: string | undefined) => {
  if (!header || header === 'Bearer expired' || header === 'Bearer revoked') throw new AuthSessionException('AUTH_SESSION_INVALID');
  return { userId: 'actor-1', authenticationLevel: header === 'Bearer customer' ? 'CUSTOMER_OTP' : 'STAFF_MFA', permissions: new Set(header === 'Bearer read-only' ? ['catalog.read'] : ['catalog.write']) };
}) };
// esbuild erases TypeScript design metadata. Supply the same dependency/body
// types emitted by the production tsc compiler; authorization metadata is untouched.
Reflect.defineMetadata('design:paramtypes', [CatalogService, CatalogImportService], CatalogController);
Reflect.defineMetadata('design:paramtypes', [Object, String, String, ProductVariantAttributesUpdateDto], CatalogController.prototype, 'updateVariantAttributes');
Reflect.defineMetadata('design:paramtypes', [AdminProductListQueryDto], CatalogController.prototype, 'adminProducts');
Reflect.defineMetadata('design:paramtypes', [ProductListQueryDto], CatalogController.prototype, 'publicProducts');

Reflect.defineMetadata('design:paramtypes', [CategoryGuideQueryDto], CatalogController.prototype, 'categoryGuideOptions');
Reflect.defineMetadata('design:paramtypes', [Object, String, CategoryUpdateDto], CatalogController.prototype, 'updateCategory');
Reflect.defineMetadata('design:paramtypes', [Object, String, CategoryCreateDto], CatalogController.prototype, 'createCategory');

@Module({ imports: [ApiFoundationModule], controllers: [CatalogController], providers: [
  { provide: CatalogService, useValue: domain }, { provide: CatalogImportService, useValue: {} },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn() } as unknown as AuditLogService) },
] })
class AuthoringHttpModule {}

describe('Catalog authoring guard and validation', () => {
  let app: INestApplication;
  let origin: string;
  const input = { expectedVersion: 2, values: [{ attributeCode: 'color', optionCode: 'red' }] };
  beforeAll(async () => {
    app = await NestFactory.create(AuthoringHttpModule, { logger: false });
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(async () => { await app.close(); });
  const request = (token?: string, body: unknown = input) => fetch(`${origin}/api/v1/catalog/admin/variants/variant-1/attributes`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'http-attribute-command', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });

  it('revalidates cached editorial HTML when a guide disappears', async () => {
    const path = `${origin}/api/v1/catalog/categories/example/seo`;
    domain.getCategorySeo.mockResolvedValue({ data: { guides: [{ slug: 'article', label: 'Title' }] } });
    const response = await fetch(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, no-cache');
    const etag = response.headers.get('etag')!;
    const headers = { 'If-None-Match': etag };
    expect((await fetch(path, { headers })).status).toBe(304);
    domain.getCategorySeo.mockResolvedValue({ data: { guides: [] } });
    const refreshed = await fetch(path, { headers });
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers.get('etag')).not.toBe(etag);
    expect(await refreshed.json()).toEqual({ data: { guides: [] } });
  });

  it('requires MFA and catalog.read for the bounded published article picker', async () => {
    const options = (token: string, query: string) => fetch(`${origin}/api/v1/catalog/admin/category-guide-options?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    for (const token of ['customer', 'staff']) expect((await options(token, '')).status).toBe(403);
    for (const query of ['page=0', 'q=' + 'x'.repeat(81), 'status=DRAFT']) expect((await options('read-only', query)).status).toBe(400);
    expect(domain.categoryGuideOptions).not.toHaveBeenCalled();
    const response = await options('read-only', 'q=test&page=2');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(domain.categoryGuideOptions).toHaveBeenCalledWith({ q: 'test', page: 2 });
  });

  it('requires catalog.write and validates ordered guide replacements before changing anything', async () => {
    const save = (token: string, guides: unknown, create = false) => fetch(`${origin}/api/v1/catalog/admin/categories${create ? '' : '/c'}`, {
      method: create ? 'POST' : 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'create-test-category' },
      body: JSON.stringify({ ...(create ? { name: 'Test', slug: 'test' } : {}), guides }),
    });
    const link = { postId: 'one', label: 'عنوان' };
    for (const token of ['customer', 'read-only']) expect((await save(token, [])).status).toBe(403);
    for (const guides of [null, [null], [[]], [link, link], [{ postId: '/bad' }], [{ ...link, slug: 'forged' }],
      [{ ...link, label: 'a'.repeat(161) }], Array.from({ length: 25 }, (_, i) => ({ postId: String(i) }))]) {
      expect((await save('staff', guides)).status).toBe(400);
    }
    expect(domain.updateCategory).not.toHaveBeenCalled();
    expect((await save('staff', [])).status).toBe(200);
    expect(domain.updateCategory).toHaveBeenCalledWith('actor-1', 'c', { guides: [] });
    expect((await save('staff', [link], true)).status).toBe(201);
    expect(domain.createCategory).toHaveBeenCalledWith('actor-1', 'create-test-category', { name: 'Test', slug: 'test', guides: [link] });
  });

  it('denies anonymous, expired and revoked sessions before invoking the domain', async () => {
    for (const token of [undefined, 'expired', 'revoked']) expect((await request(token)).status).toBe(401);
    expect(domain.updateVariantAttributes).not.toHaveBeenCalled();
  });
  it('requires staff MFA and the current catalog.write permission', async () => {
    for (const token of ['customer', 'read-only']) expect((await request(token)).status).toBe(403);
    expect(domain.updateVariantAttributes).not.toHaveBeenCalled();
  });
  it('uses the resolved principal, path, exact body and idempotency key', async () => {
    expect((await request('staff')).status).toBe(200);
    expect(domain.updateVariantAttributes).toHaveBeenCalledWith('actor-1', 'http-attribute-command', 'variant-1', input);
  });
  it('enforces staff catalog-read authorization and validates the evidence filter', async () => {
    const requestList = (token?: string, value = 'MISSING_PACKING') => fetch(`${origin}/api/v1/catalog/admin/products?logisticsCompleteness=${value}&page=2`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    expect((await requestList()).status).toBe(401);
    expect((await requestList('customer')).status).toBe(403);
    expect((await requestList('staff')).status).toBe(403);
    expect((await requestList('read-only', 'INVALID')).status).toBe(400);
    expect(domain.listAdminProducts).not.toHaveBeenCalled();
    const response = await requestList('read-only');
    expect(response.status).toBe(200);
    expect(domain.listAdminProducts).toHaveBeenCalledWith(expect.objectContaining({ logisticsCompleteness: 'MISSING_PACKING', page: 2 }));
    expect(await response.json()).toMatchObject({ data: { logisticsSummary: { filter: 'MISSING_PACKING', matchingVariantCount: 0 } } });
    expect((await fetch(`${origin}/api/v1/catalog/products?logisticsCompleteness=MISSING_PACKING`)).status).toBe(400);
    expect(domain.listPublicProducts).not.toHaveBeenCalled();
  });
  it.each([
    { ...input, actorId: 'another-user' }, { ...input, expectedVersion: -1 }, { ...input, values: [{ attributeCode: 'color', optionId: 'foreign-id' }] },
    { ...input, values: [{ attributeCode: 'color', optionCode: 'red', isVariantAxis: true }] }, { ...input, values: Array.from({ length: 101 }, () => input.values[0]) },
  ])('rejects owner/definition injection and invalid bounds: %j', async body => {
    expect((await request('staff', body)).status).toBe(400);
    expect(domain.updateVariantAttributes).not.toHaveBeenCalled();
  });
});
