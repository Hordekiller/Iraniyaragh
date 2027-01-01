import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { ConfigService } from '@nestjs/config';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { DiscoveryService } from './discovery.service';
import { CatalogService } from '../catalog/catalog.service';

describe.sequential('Real catalog sitemap PostgreSQL acceptance', () => {
  const prisma = new PrismaService();
  const config = new ConfigService({ NODE_ENV: 'production', PUBLIC_WEB_ORIGIN: 'https://iraniyaragh.com' });
  const service = new DiscoveryService(prisma, config);
  const run = randomUUID().replaceAll('-', '').slice(0, 16);
  const products: string[] = [], categories: string[] = [];
  let brandId = '', rootSlug = '', leafSlug = '', liveSlug = '', draftSlug = '', archivedSlug = '';
  let liveId = '';
  const makeProduct = async (suffix: string, status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED', active = true) => {
    const row = await prisma.product.create({ data: { name: `SEO TEST ${run} ${suffix}`, slug: `seo-${run}-${suffix}`, status, categoryId: categories.at(-1), brandId,
      variants: { create: { sku: `SEO-${run}-${suffix}`, skuKey: `SEO-${run}-${suffix}`.toUpperCase(), combinationSignature: 'empty', salePrice: 10000n, status: active ? 'ACTIVE' : 'INACTIVE', isActive: active } } } });
    products.push(row.id); return row;
  };
  beforeAll(async () => {
    assertIsolatedTestDatabase({ databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV });
    await prisma.$connect();
    const brand = await prisma.brand.create({ data: { name: `SEO TEST ${run}`, slug: `seo-${run}-brand` } }); brandId = brand.id;
    for (let depth = 0; depth < 4; depth++) {
      const row = await prisma.category.create({ data: { name: `SEO TEST ${run} ${depth}`, slug: `seo-${run}-category-${depth}`, parentId: categories.at(-1) } });
      categories.push(row.id); if (!depth) rootSlug = row.slug; leafSlug = row.slug;
    }
    const live = await makeProduct('published', 'ACTIVE'); liveId = live.id; liveSlug = live.slug;
    draftSlug = (await makeProduct('draft', 'DRAFT')).slug;
    archivedSlug = (await makeProduct('archived', 'ARCHIVED')).slug;
    await makeProduct('inactive-sku', 'ACTIVE', false);
  });
  afterAll(async () => {
    await prisma.productVariant.deleteMany({ where: { productId: { in: products } } });
    await prisma.product.deleteMany({ where: { id: { in: products } } });
    for (const id of categories.toReversed()) await prisma.category.delete({ where: { id } });
    if (brandId) await prisma.brand.delete({ where: { id: brandId } });
    await prisma.$disconnect();
  });
  const locations = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(match => match[1]!);
  const filename = (url: string) => new URL(url).pathname.split('/').at(-1)!;

  it('advertises one configured origin, published products and all category ancestors without stock fabrication', async () => {
    const index = (await service.index()).body.toString();
    expect(index).toContain('<sitemapindex'); expect(index).not.toMatch(/undefined|localhost|__Host-/);
    const urls: string[] = [];
    for (const shard of locations(index)) {
      expect(shard.startsWith('https://iraniyaragh.com/sitemaps/')).toBe(true);
      const artifact = await service.shard(filename(shard)); expect(artifact.contentType).toBe('application/gzip');
      urls.push(...locations(gunzipSync(artifact.body).toString()));
    }
    expect(urls).toContain(`https://iraniyaragh.com/products/${liveSlug}`);
    expect(urls).toContain(`https://iraniyaragh.com/categories/${rootSlug}`);
    expect(urls).toContain(`https://iraniyaragh.com/categories/${leafSlug}`);
    expect(urls).not.toContain(`https://iraniyaragh.com/products/${draftSlug}`);
    expect(urls).not.toContain(`https://iraniyaragh.com/products/${archivedSlug}`);
    expect(urls.some(url => /^\/(?:account|checkout|cart|admin|api)(?:\/|$)/u.test(new URL(url).pathname))).toBe(false);
    expect(urls.some(url => /\/policies\//u.test(url))).toBe(false);
    expect(urls.every(url => !new URL(url).search && !new URL(url).hash)).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
    expect(await prisma.inventoryBalance.count({ where: { variant: { productId: liveId } } })).toBe(0);
  });
  it('shares indexability with public rendering, including ancestor categories and out-of-stock products', async () => {
    expect(await service.catalogPolicy('products', liveSlug)).toEqual({ data: { indexable: true, canonicalPath: `/products/${liveSlug}` } });
    expect(await service.catalogPolicy('categories', rootSlug)).toEqual({ data: { indexable: true, canonicalPath: `/categories/${rootSlug}` } });
    await expect(service.catalogPolicy('products', draftSlug)).rejects.toMatchObject({ status: 404 });
    await expect(service.catalogPolicy('products', archivedSlug)).rejects.toMatchObject({ status: 404 });
    await expect(service.catalogPolicy('products', '../admin')).rejects.toMatchObject({ status: 404 });
    await expect(service.shard('products-invalid.xml.gz')).rejects.toMatchObject({ status: 404 });
    const robots = service.robots().body.toString(); expect(robots).toContain('Sitemap: https://iraniyaragh.com/sitemap.xml');
    const preview = new DiscoveryService(prisma, new ConfigService({ NODE_ENV: 'staging', PUBLIC_WEB_ORIGIN: 'https://iraniyaragh.com' }));
    expect(preview.robots().body.toString()).toBe('User-agent: *\nDisallow: /\n');
  });
  it('excludes imported demo records without hiding a real brand or product', async () => {
    const demoSlug = `demo-v1-${run}`;
    const demoBrand = await prisma.brand.create({ data: { name: '[دمو] نمونه', slug: `${demoSlug}-brand` } });
    const demoCategory = await prisma.category.create({ data: { name: '[دمو] نمونه', slug: `${demoSlug}-category` } });
    const demoProduct = await prisma.product.create({ data: { name: '[دمو] کالا', slug: `${demoSlug}-product`, status: 'ACTIVE', brandId: demoBrand.id, categoryId: demoCategory.id,
      variants: { create: { sku: `DEMO-V1-${run}`, skuKey: `DEMO-V1-${run}`, combinationSignature: 'empty', salePrice: 10000n, status: 'ACTIVE', isActive: true } } } });
    const linked = await prisma.product.create({ data: { name: 'Ordinary slug linked to test brand', slug: `${run}-linked-test-brand`, status: 'ACTIVE', brandId: demoBrand.id,
      variants: { create: { sku: `LINKED-DEMO-${run}`, skuKey: `LINKED-DEMO-${run}`, combinationSignature: 'empty', salePrice: 20000n, status: 'ACTIVE', isActive: true } } } });
    try {
      const catalog = new CatalogService(prisma, {} as never, {} as never);
      expect((await catalog.listBrands()).data.items.some(item => item.id === demoBrand.id)).toBe(false);
      expect((await catalog.listBrands()).data.items.some(item => item.id === brandId)).toBe(true);
      expect((await catalog.listCategories()).data.items.some(item => item.id === demoCategory.id)).toBe(false);
      expect((await catalog.listPublicProducts({ slugs: demoProduct.slug })).data.items).toEqual([]);
      expect((await catalog.listPublicProducts({ slugs: linked.slug })).data.items).toEqual([]);
      await expect(service.catalogPolicy('products', demoProduct.slug)).rejects.toMatchObject({ status: 404 });
      await expect(service.catalogPolicy('products', linked.slug)).rejects.toMatchObject({ status: 404 });
      await expect(service.catalogPolicy('categories', demoCategory.slug)).rejects.toMatchObject({ status: 404 });
      const index = (await service.index()).body.toString();
      for (const shard of locations(index)) expect(gunzipSync((await service.shard(filename(shard))).body).toString()).not.toContain(demoSlug);
    } finally {
      await prisma.productVariant.deleteMany({ where: { productId: demoProduct.id } });
      await prisma.productVariant.deleteMany({ where: { productId: linked.id } });
      await prisma.product.delete({ where: { id: demoProduct.id } });
      await prisma.product.delete({ where: { id: linked.id } });
      await prisma.category.delete({ where: { id: demoCategory.id } });
      await prisma.brand.delete({ where: { id: demoBrand.id } });
    }
  });
  it('reconciles renamed URLs, moved ancestors and the last active variant across public policy and gzip shards', async () => {
    const brand = await prisma.brand.findUniqueOrThrow({ where: { id: brandId } });
    const variant = await prisma.productVariant.findFirstOrThrow({ where: { productId: liveId } });
    const leaf = categories.at(-1)!;
    const moved = await prisma.category.create({ data: { name: 'TEST ONLY ' + run, slug: 'seo-' + run + '-moved' } });
    const renamed = liveSlug + '-changed', newLeaf = leafSlug + '-changed';
    const snapshot = async () => {
      const result = new Set<string>();
      const index = (await service.index()).body.toString();
      for (const url of locations(index).filter(url => /\/(products|categories|brands)-/u.test(url))) {
        const xml = gunzipSync((await service.shard(filename(url))).body).toString();
        for (const location of locations(xml)) {
          const path = new URL(location).pathname;
          if (path.includes(run)) {
            expect(result.has(path)).toBe(false);
            result.add(path);
          }
        }
      }
      return result;
    };
    try {
      const before = await snapshot();
      expect(before.size).toBe(6);
      await prisma.$transaction([
        prisma.product.update({ where: { id: liveId }, data: { slug: renamed } }),
        prisma.category.update({ where: { id: leaf }, data: { slug: newLeaf, parentId: moved.id } }),
      ]);
      const expected = new Set([`/products/${renamed}`, `/categories/${newLeaf}`, `/categories/${moved.slug}`, `/brands/${brand.slug}`]);
      expect(await snapshot()).toEqual(expected);
      expect((await service.catalogPolicy('categories', rootSlug)).data.indexable).toBe(false);
      await expect(service.catalogPolicy('products', liveSlug)).rejects.toMatchObject({ status: 404 });
      await prisma.productVariant.update({ where: { id: variant.id }, data: { status: 'INACTIVE', isActive: false } });
      expect(await snapshot()).toEqual(new Set());
      for (const path of expected) {
        const [, kind, slug] = path.split('/');
        expect((await service.catalogPolicy(kind!, slug!)).data.indexable).toBe(false);
      }
      await prisma.productVariant.update({ where: { id: variant.id }, data: { status: 'ACTIVE', isActive: true } });
      expect(await snapshot()).toEqual(expected);
      await prisma.product.update({ where: { id: liveId }, data: { brandId: null } });
      expected.delete(`/brands/${brand.slug}`);
      expect(await snapshot()).toEqual(expected);
      expect((await service.catalogPolicy('brands', brand.slug)).data.indexable).toBe(false);
    } finally {
      await prisma.$transaction([
        prisma.productVariant.update({ where: { id: variant.id }, data: { status: 'ACTIVE', isActive: true } }),
        prisma.product.update({ where: { id: liveId }, data: { slug: liveSlug, brandId } }),
        prisma.category.update({ where: { id: leaf }, data: { slug: leafSlug, parentId: categories.at(-2)! } }),
        prisma.category.delete({ where: { id: moved.id } }),
      ]);
    }
  });
  it('revalidates an old shard after archival rather than serving stale public URLs', async () => {
    const oldIndex = (await service.index()).body.toString();
    await prisma.product.update({ where: { id: liveId }, data: { status: 'ARCHIVED' } });
    for (const url of locations(oldIndex).filter(url => url.includes('/products-'))) {
      try { expect(gunzipSync((await service.shard(filename(url))).body).toString()).not.toContain(liveSlug); }
      catch (error) { expect(error).toMatchObject({ status: 404 }); }
    }
    await expect(service.catalogPolicy('products', liveSlug)).rejects.toMatchObject({ status: 404 });
    expect((await service.catalogPolicy('categories', rootSlug)).data.indexable).toBe(false);
  });
  it('automatically discovers a newly published product without a rebuild or manual sitemap edit', async () => {
    const readProductUrls = async () => {
      const index = (await service.index()).body.toString();
      const urls: string[] = [];
      for (const url of locations(index).filter(url => url.includes('/products-'))) {
        urls.push(...locations(gunzipSync((await service.shard(filename(url))).body).toString()));
      }
      return urls;
    };
    // Prime the index before creation, then publish through the real database
    // lifecycle. The next request must see it without cache flushing or builds.
    await readProductUrls();
    const later = await makeProduct('published-later', 'DRAFT');
    const url = `https://iraniyaragh.com/products/${later.slug}`;
    expect(await readProductUrls()).not.toContain(url);
    await prisma.product.update({ where: { id: later.id }, data: { status: 'ACTIVE' } });
    expect(await readProductUrls()).toContain(url);
    expect((await service.catalogPolicy('products', later.slug)).data.indexable).toBe(true);
    await prisma.product.update({ where: { id: later.id }, data: { status: 'ARCHIVED' } });
    expect(await readProductUrls()).not.toContain(url);
  });
});
