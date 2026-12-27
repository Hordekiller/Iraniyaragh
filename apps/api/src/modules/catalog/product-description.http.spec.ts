import 'reflect-metadata';
import { BadRequestException, ConflictException, Module, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFoundationModule } from '../../common/api-foundation.module';
import { configureRequestBody, JSON_BODY_LIMIT_BYTES } from '../../common/request-body';
import { AuditLogService } from '../audit/audit-log.service';
import { AuthGuard } from '../auth/auth.guard';
import { AuthPrincipalService } from '../auth/auth-principal.service';
import { AuthSessionException } from '../auth/auth-session.service';
import { CatalogController } from './catalog.controller';
import { CatalogImportService } from './catalog-import.service';
import { CatalogService } from './catalog.service';
import { BrandCreateDto, BrandUpdateDto, ProductBrandUpdateDto, ProductCreateDto, ProductDescriptionDto, ProductSlugUpdateDto } from './catalog.dto';

const domain = {
  createBrand: vi.fn(async () => ({ data: { brand: { id: 'new-brand' } } })),
  updateBrand: vi.fn(async (_actor: string, id: string, body: BrandUpdateDto) => ({ data: { brand: { id, ...body, slug: 'امیت' } } })),
  updateProductBrand: vi.fn(async (_actor: string, key: string, id: string, body: ProductBrandUpdateDto) => {
    if (!key) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Idempotency-Key is required.' });
    if (body.expectedVersion !== 3) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
    return { data: { product: { id, brandId: body.brandId, version: 4 } } };
  }),
  createProduct: vi.fn(async (_actor: string, _key: string, body: ProductCreateDto) => ({ data: { product: { id: 'test-product', ...body, version: 1 } } })),
  updateProductSlug: vi.fn(async (_actor: string, key: string, id: string, body: ProductSlugUpdateDto) => {
    if (!key) throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'Idempotency-Key is required.' });
    if (body.expectedVersion !== 3) throw new ConflictException({ code: 'STALE_VERSION', message: 'version conflict' });
    return { data: { product: { id, slug: body.slug, version: 4 } } };
  }),
  updateProductDescription: vi.fn(async (_actor: string, _key: string, id: string, body: ProductDescriptionDto) => ({ data: { product: { id, description: body.description, version: body.expectedVersion + 1 } } })),
};
const resolver = { resolveBearerToken: vi.fn(async (header?: string) => {
  if (!header) throw new AuthSessionException('AUTH_SESSION_INVALID');
  return { userId: 'test-actor', authenticationLevel: header === 'Bearer customer' ? 'CUSTOMER_OTP' : 'STAFF_MFA', authenticatedAt: new Date(Date.now() - (header === 'Bearer stale' ? 6 * 60 * 1000 : 0)), permissions: new Set(header === 'Bearer reader' ? ['catalog.read'] : ['catalog.write']) };
}) };
// Match production tsc metadata; Vitest's transformer omits it.
Reflect.defineMetadata('design:paramtypes', [CatalogService, CatalogImportService], CatalogController);
Reflect.defineMetadata('design:paramtypes', [Object, String, ProductCreateDto], CatalogController.prototype, 'createProduct');
Reflect.defineMetadata('design:paramtypes', [Object, String, String, ProductDescriptionDto], CatalogController.prototype, 'description');
Reflect.defineMetadata('design:paramtypes', [Object, String, String, ProductSlugUpdateDto], CatalogController.prototype, 'productSlug');
Reflect.defineMetadata('design:paramtypes', [Object, String, String, ProductBrandUpdateDto], CatalogController.prototype, 'productBrand');
Reflect.defineMetadata('design:paramtypes', [Object, String, BrandUpdateDto], CatalogController.prototype, 'updateBrand');
Reflect.defineMetadata('design:paramtypes', [Object, String, BrandCreateDto], CatalogController.prototype, 'createBrand');
@Module({ imports: [ApiFoundationModule], controllers: [CatalogController], providers: [
  { provide: CatalogService, useValue: domain }, { provide: CatalogImportService, useValue: {} },
  { provide: APP_GUARD, useValue: new AuthGuard(resolver as unknown as AuthPrincipalService, { record: vi.fn() } as unknown as AuditLogService) },
] }) class DescriptionHttpModule {}

describe('Persian product description HTTP transport', () => {
  let app: NestExpressApplication, origin: string;
  const description = `<h2>راهنمای خرید یراق</h2><p>${'توضیحات دقیق محصول و راهنمای نصب '.repeat(2500)}</p>`;
  const request = (body: unknown, token: string | undefined = 'staff', create = false) => fetch(`${origin}/api/v1/catalog/admin/products${create ? '' : '/test-product/description'}`, {
    method: create ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'description-http-save-test', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(DescriptionHttpModule, { logger: false });
    configureRequestBody(app);
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1'); origin = await app.getUrl();
  });
  beforeEach(() => vi.clearAllMocks()); afterAll(async () => app.close());
  it('accepts valid Persian HTML above the default 100 KiB JSON limit without truncation', async () => {
    expect(description.length).toBeLessThan(100000);
    expect(Buffer.byteLength(JSON.stringify({ description, expectedVersion: 1 }))).toBeGreaterThan(100 * 1024);
    const response = await request({ description, expectedVersion: 1 });
    expect(response.status).toBe(200);
    expect((await response.json()).data.product.description).toBe(description);
    expect(domain.updateProductDescription).toHaveBeenCalledWith('test-actor', 'description-http-save-test', 'test-product', { description, expectedVersion: 1 });
  });
  it('accepts the same Persian description when creating a product', async () => {
    const body = { name: 'کالای آزمایشی', slug: 'synthetic-product', description };
    expect((await request(body, 'staff', true)).status).toBe(201);
    expect(domain.createProduct).toHaveBeenCalledWith('test-actor', 'description-http-save-test', body);
  });
  it('still rejects overlong descriptions and unsupported fields before any domain mutation', async () => {
    for (const body of [{ description: 'ی'.repeat(100001), expectedVersion: 1 }, { description, expectedVersion: 1, actorId: 'spoof' }]) {
      expect((await request(body)).status).toBe(400);
    }
    expect(domain.updateProductDescription).not.toHaveBeenCalled();
  });
  it('retains staff MFA and current write permission for large requests', async () => {
    const body = { description, expectedVersion: 1 };
    expect((await request(body, '')).status).toBe(401);
    for (const token of ['reader', 'customer']) expect((await request(body, token)).status).toBe(403);
    expect(domain.updateProductDescription).not.toHaveBeenCalled();
  });
  it('protects slug changes with staff MFA, current permission, validation and idempotency', async () => {
    const rename = (token: string, body: unknown, key = 'slug-http-command') => fetch(`${origin}/api/v1/catalog/admin/products/test-product/slug`, {
      method: 'PATCH', headers: {
        'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      }, body: JSON.stringify(body),
    });
    const input = { slug: 'new-address', expectedVersion: 3 };
    expect((await rename('', input)).status).toBe(401);
    for (const token of ['reader', 'customer']) expect((await rename(token, input)).status).toBe(403);
    expect((await rename('staff', { ...input, slug: '../invalid' })).status).toBe(400);
    expect(domain.updateProductSlug).not.toHaveBeenCalled();
    expect((await rename('staff', input, '')).status).toBe(400);
    expect((await rename('staff', { ...input, expectedVersion: 2 })).status).toBe(409);
    const response = await rename('staff', input);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { product: { id: 'test-product', slug: input.slug, version: 4 } } });
    expect(domain.updateProductSlug).toHaveBeenLastCalledWith('test-actor', 'slug-http-command', 'test-product', input);
  });
  it('permits legacy brand metadata edits with the immutable slug omitted, but keeps Unicode slug creation/update invalid', async () => {
    const requestBrand = (method: 'POST' | 'PATCH', body: unknown) => fetch(`${origin}/api/v1/catalog/admin/brands${method === 'PATCH' ? '/legacy-brand' : ''}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer staff', 'Idempotency-Key': 'brand-http-legacy' }, body: JSON.stringify(body),
    });
    expect((await requestBrand('POST', { name: 'امیت', slug: 'امیت' })).status).toBe(400);
    expect(domain.createBrand).not.toHaveBeenCalled();
    expect((await requestBrand('PATCH', { seoTitle: 'محصولات برند امیت', slug: 'امیت' })).status).toBe(400);
    expect(domain.updateBrand).not.toHaveBeenCalled();
    const input = { seoTitle: 'محصولات برند امیت', seoOgTitle: 'محصولات برند امیت' };
    const response = await requestBrand('PATCH', input);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { brand: { id: 'legacy-brand', slug: 'امیت', ...input } } });
    expect(domain.updateBrand).toHaveBeenCalledExactlyOnceWith('test-actor', 'legacy-brand', input);
  });

  it('protects brand-only correction with fresh MFA, current permission, explicit nullable brand and idempotency', async () => {
    const correct = (token: string, body: unknown, key = 'brand-http-command') => fetch(`${origin}/api/v1/catalog/admin/products/test-product/brand`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'Idempotency-Key': key } : {}) }, body: JSON.stringify(body),
    });
    const input = { brandId: null, expectedVersion: 3 };
    expect((await correct('', input)).status).toBe(401);
    for (const token of ['reader', 'customer']) expect((await correct(token, input)).status).toBe(403);
    const stale = await correct('stale', input);
    expect(stale.status).toBe(401);
    expect(await stale.json()).toMatchObject({ code: 'AUTH_REAUTHENTICATION_REQUIRED' });
    for (const body of [
      { expectedVersion: 3 }, { ...input, brandId: '' }, { ...input, brandId: 2 }, { ...input, brandId: '../wrong' },
      { ...input, brandId: 'a'.repeat(129) }, { ...input, expectedVersion: 0 }, { ...input, salePrice: 1 }, { ...input, slug: 'different' },
    ]) expect((await correct('staff', body)).status).toBe(400);
    expect(domain.updateProductBrand).not.toHaveBeenCalled();
    expect((await correct('staff', input, '')).status).toBe(400);
    expect((await correct('staff', { ...input, expectedVersion: 2 })).status).toBe(409);
    for (const brandId of [null, 'verified-brand']) {
      const command = { ...input, brandId };
      const response = await correct('staff', command);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: { product: { id: 'test-product', brandId, version: 4 } } });
      expect(domain.updateProductBrand).toHaveBeenLastCalledWith('test-actor', 'brand-http-command', 'test-product', command);
    }
  });

  it('returns a bounded definitive 413 envelope for oversized JSON without exposing content', async () => {
    const response = await request({ description: 'x'.repeat(JSON_BODY_LIMIT_BYTES + 1), expectedVersion: 1 });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ code: 'PAYLOAD_TOO_LARGE', statusCode: 413, message: 'The JSON request exceeds the allowed size.', requestId: expect.any(String) });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(domain.updateProductDescription).not.toHaveBeenCalled();
  });
});
