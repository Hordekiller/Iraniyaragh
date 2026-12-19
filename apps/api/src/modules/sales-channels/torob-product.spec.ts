import { generateKeyPairSync, sign } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { publicCatalogProductSql } from '../catalog/public-catalog-policy';
import { projectTorobProduct } from './torob-product-projection';
import * as protocol from './torob-product-protocol';
import { parseTorobProductRequest, verifyTorobProductToken } from './torob-product-protocol';
import { TorobProductController } from './torob-product.controller';
import type { TorobProductService } from './torob-product.service';

const origin = 'https://iraniyaragh.com';
const audience = new URL(origin).host;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const compact = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(overrides: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const message = compact({ alg: 'EdDSA', typ: 'JWT', v: 1, ...header }) + '.' +
    compact({ aud: audience, nbf: 100, exp: 200, ...overrides });
  return message + '.' + sign(null, Buffer.from(message), privateKey).toString('base64url');
}

describe('Torob Product API v3', () => {
  it('authenticates synthetic valid Ed25519 credentials and pins version, algorithm, times and audience', () => {
    const verify = (value: string, version: string = '1') => verifyTorobProductToken(value, version, audience, publicKey, 150);
    expect(verify(token())).toBe(true);
    for (const invalid of [token({ aud: 'wrong.example' }), token({ aud: [audience] }), token({ nbf: 151 }),
      token({ exp: 150 }), token({ exp: '200' }), token({ nbf: null }), token({}, { alg: 'none' }),
      token({}, { v: 2 }), token({}, { crit: ['unknown'] }), token() + '.', 'x'.repeat(4097)]) {
      expect(verify(invalid)).toBe(false);
    }
    expect(verify(token(), '2')).toBe(false);
    const wrongKey = generateKeyPairSync('ed25519').publicKey;
    expect(verifyTorobProductToken(token(), '1', audience, wrongKey, 150)).toBe(false);
  });

  it('recognizes the four official request modes and rejects mixed, foreign or oversize values', () => {
    expect(parseTorobProductRequest({ page: 2, sort: 'date_added_desc' }, origin)).toEqual({ kind: 'page', page: 2, sort: 'date_added_desc' });
    expect(parseTorobProductRequest({ page: 1, sort: 'date_updated_desc' }, origin)).toMatchObject({ kind: 'page' });
    expect(parseTorobProductRequest({ sort: 'product_id_desc' }, origin)).toEqual({ kind: 'cursor', cursor: null });
    expect(parseTorobProductRequest({ sort: 'product_id_desc', cursor: 'abc-1' }, origin)).toEqual({ kind: 'cursor', cursor: 'abc-1' });
    expect(parseTorobProductRequest({ page_uniques: ['a','a','b'] }, origin)).toEqual({ kind: 'unique', identifiers: ['a','b'] });
    expect(parseTorobProductRequest({ page_urls: [origin + '/products/hinge'] }, origin)).toMatchObject({ kind: 'url' });
    for (const invalid of [{}, { page: 1 }, { page: 0, sort: 'date_added_desc' }, { page: '1', sort: 'date_added_desc' },
      { sort: 'product_id_desc', page: 1 }, { sort: 'product_id_desc', size: 100 }, { sort: 'product_id_desc', cursor: '' },
      { page_urls: ['https://evil.example/products/a'] }, { page_urls: [origin + '/#bad'] },
      { page_uniques: Array.from({ length: 101 }, () => 'a') }, { cursor: 'abc', sort: 'date_added_desc' }]) {
      expect(parseTorobProductRequest(invalid, origin)).toBeNull();
    }
  });

  it('never accesses query service by default or on invalid credentials', async () => {
    const implementation = { products: vi.fn() };
    const response = { status: vi.fn() } as unknown as Response;
    const controller = (flag?: string, environment = 'production') => new TorobProductController(new ConfigService({
      NODE_ENV: environment, PUBLIC_WEB_ORIGIN: origin, PUBLIC_MEDIA_ORIGIN: origin + '/media/products',
      ...(flag ? { TOROB_PRODUCT_API_ENABLED: flag } : {}),
    }, { skipProcessEnv: true }), implementation as unknown as TorobProductService);
    await controller().fetch({}, token(), '1', 'application/json', response);
    expect(response.status).toHaveBeenLastCalledWith(403);
    await controller('true', 'staging').fetch({}, token(), '1', 'application/json', response);
    expect(response.status).toHaveBeenLastCalledWith(403);
    await controller('true').fetch({}, token(), '1', 'application/json', response);
    expect(response.status).toHaveBeenLastCalledWith(401);
    expect(implementation.products).not.toHaveBeenCalled();
  });

  it('keeps canonical demo and payment fixture exclusions even in staging', () => {
    vi.stubEnv('NODE_ENV', 'staging');
    try {
      expect(publicCatalogProductSql().sql).toBe('TRUE');
      expect(publicCatalogProductSql('p', { alwaysExcludeFixtures: true }).sql).toContain('seed_demo_');
      expect(publicCatalogProductSql('p', { alwaysExcludeFixtures: true }).values).toContain('payment-acceptance-10000-toman');
    } finally { vi.unstubAllEnvs(); }
  });

  it('uses stable variant identity and precise public prices, never guessing price or images', () => {
    const input = {
      productId: 'p', variantId: 'v', slug: 'hinge', title: 'لولا', priceRial: 100_000n,
      available: true, pricePublic: true, published: true, imageUrls: [origin + '/media/image.webp'],
      createdAt: new Date('2026-03-01'), updatedAt: new Date('2026-03-02'),
    };
    expect(projectTorobProduct(input, origin)).toMatchObject({
      page_unique: 'v', page_url: origin + '/products/hinge?variant=v',
      product_group_id: 'p', current_price: 10_000, availability: true, spec: {},
    });
    expect(projectTorobProduct({ ...input, available: false }, origin)).toMatchObject({ current_price: 0, availability: false });
    expect(projectTorobProduct({ ...input, priceRial: 100_001n }, origin)).toBeNull();
    expect(projectTorobProduct({ ...input, pricePublic: false }, origin)).toBeNull();
    expect(projectTorobProduct({ ...input, published: false }, origin)).toBeNull();
    expect(projectTorobProduct({ ...input, imageUrls: ['/thumb.webp'] }, origin)).toBeNull();
  });
});

describe('Torob partner HTTP registration', () => {
  async function start(config: ConfigService) {
    const { Module, VersioningType } = await import('@nestjs/common');
    const { NestFactory } = await import('@nestjs/core');
    const { TorobProductService } = await import('./torob-product.service');
    const implementation = { products: vi.fn() };
    Reflect.defineMetadata('design:paramtypes', [ConfigService, TorobProductService], TorobProductController);
    class TestModule {}
    Module({ controllers: [TorobProductController], providers: [
      { provide: ConfigService, useValue: config },
      { provide: TorobProductService, useValue: implementation },
    ] })(TestModule);
    const app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    await app.listen(0, '127.0.0.1');
    return { app, implementation };
  }

  it('serves the unversioned partner path behind the API prefix and returns exact default-off JSON', async () => {
    const { app, implementation } = await start(new ConfigService({}, { skipProcessEnv: true }));
    try {
      const http = await fetch((await app.getUrl()) + '/api/torob_api/v3/products', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: 1, sort: 'date_added_desc' }),
      });
      expect(http.status).toBe(403);
      expect(http.headers.get('cache-control')).toBe('private, no-store');
      expect(await http.json()).toEqual({ error: 'Product synchronization is disabled.' });
      expect(implementation.products).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('requires a signed v1 token and the exact HTTP version before querying products', async () => {
    const { app, implementation } = await start(new ConfigService({
      NODE_ENV: 'production', TOROB_PRODUCT_API_ENABLED: 'true',
      PUBLIC_WEB_ORIGIN: origin, PUBLIC_MEDIA_ORIGIN: origin + '/media/products',
    }, { skipProcessEnv: true }));
    const verify = protocol.verifyTorobProductToken;
    const verifier = vi.spyOn(protocol, 'verifyTorobProductToken').mockImplementation(
      (value, version, host) => verify(value, version, host, publicKey, 150),
    );
    try {
      const url = (await app.getUrl()) + '/api/torob_api/v3/products';
      const post = (value: string, version: string | null = '1') => fetch(url, {
        method: 'POST', headers: {
          'content-type': 'application/json', 'x-torob-token': value,
          ...(version === null ? {} : { 'x-torob-token-version': version }),
        },
        body: JSON.stringify({ page: 1, sort: 'date_added_desc' }),
      });
      const header = { v: '1' };
      const valid = token({}, header);
      for (const v of [undefined, null, false, true, 0, 2, '', '2', '01', '1.0', ' 1', '1 ', [1], {}]) {
        expect((await post(token({}, { v }))).status).toBe(401);
      }
      const [encoded, claims] = valid.split('.');
      const signature = token().split('.')[2];
      for (const invalid of [
        [encoded, claims, signature].join('.'), token({}, { ...header, alg: 'none' }),
        token({ aud: 'wrong.example' }, header), token({ exp: 150 }, header), token({ nbf: 151 }, header),
      ]) {
        expect((await post(invalid)).status).toBe(401);
      }
      for (const version of [null, '2', '01']) {
        expect((await post(valid, version)).status).toBe(401);
      }
      expect(implementation.products).not.toHaveBeenCalled();
      implementation.products.mockResolvedValue({ products: [] });
      for (const value of [valid, token()]) {
        const response = await post(value);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ products: [] });
      }
      expect(implementation.products).toHaveBeenCalledTimes(2);
    } finally {
      verifier.mockRestore();
      await app.close();
    }
  });
});
