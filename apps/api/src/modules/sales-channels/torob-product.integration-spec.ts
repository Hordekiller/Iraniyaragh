import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../database/prisma.service';
import { assertIsolatedTestDatabase } from '../../test/database-url.guard';
import { parseTorobProductRequest } from './torob-product-protocol';
import { TorobProductService } from './torob-product.service';

describe('Torob v3 product detail on PostgreSQL', () => {
  const origin = 'https://shop.example';
  const bare = origin + '/products/fixture';
  const alias = origin + '/products/old-fixture';
  const other = origin + '/products/other';
  let db: PrismaService;
  let service: TorobProductService;

  beforeAll(async () => {
    const { databaseUrl } = assertIsolatedTestDatabase({
      databaseUrl: process.env.DATABASE_URL, nodeEnvironment: process.env.NODE_ENV,
    });
    // Keep the real query and transaction on one session. Shadow only its
    // source tables, retaining the migrated column types and no shared rows.
    const url = new URL(databaseUrl);
    url.searchParams.set('connection_limit', '1');
    db = new PrismaService({ datasourceUrl: url.href });
    service = new TorobProductService(db);
    for (const table of ['Product', 'ProductVariant', 'ProductUrlKey', 'InventoryBalance',
      'Warehouse', 'WarehouseLocation', 'ProductMedia', 'ProductMediaRendition']) {
      await db.$executeRawUnsafe(`CREATE TEMP TABLE "${table}" AS SELECT * FROM public."${table}" WITH NO DATA`);
    }
    await db.$executeRaw`INSERT INTO pg_temp."Product" (id, slug, name, status, "updatedAt") VALUES
      ('p', 'fixture', 'Fixture', 'ACTIVE', now()), ('q', 'other', 'Other', 'ACTIVE', now()),
      ('h', 'hidden', 'Hidden', 'DRAFT', now())`;
    await db.$executeRaw`INSERT INTO pg_temp."ProductUrlKey" (key, "productId") VALUES
      ('fixture','p'), ('old-fixture','p'), ('other','q'), ('hidden','h')`;
    await db.$executeRaw`INSERT INTO pg_temp."ProductVariant"
      (id, "productId", status, "isActive", "inventoryUnit", "salePrice", "createdAt", "updatedAt") VALUES
      ('off','p','INACTIVE',true,'PIECE',1000,'2024-01-01',now()),
      ('disabled','p','ACTIVE',false,'PIECE',1000,'2024-01-01',now()),
      ('empty','p','ACTIVE',true,'PIECE',1000,'2024-01-02',now()),
      ('b','p','ACTIVE',true,'PIECE',2000,'2024-01-03',now()),
      ('a','p','ACTIVE',true,'PIECE',3000,'2024-01-03',now()),
      ('z','q','ACTIVE',true,'PIECE',4000,'2024-01-02',now()),
      ('y','q','ACTIVE',true,'PIECE',5000,'2024-01-03',now()),
      ('hidden','h','ACTIVE',true,'PIECE',1000,'2024-01-01',now())`;
    await db.$executeRaw`INSERT INTO pg_temp."Warehouse" (id,"isActive") VALUES ('w',true)`;
    await db.$executeRaw`INSERT INTO pg_temp."WarehouseLocation" (id,"warehouseId","isActive") VALUES ('l','w',true)`;
    await db.$executeRaw`INSERT INTO pg_temp."InventoryBalance" ("variantId","warehouseId","locationId",available)
      VALUES ('off','w','l',10), ('disabled','w','l',10), ('b','w','l',10), ('a','w','l',1)`;
    await db.$executeRaw`INSERT INTO pg_temp."ProductMedia"
      (id,"productId","assetScope",state,kind,role,"altText",position,"updatedAt")
      SELECT id,id,'PRODUCT','READY','IMAGE','PRIMARY','fixture',0,now() FROM pg_temp."Product"`;
    await db.$executeRaw`INSERT INTO pg_temp."ProductMediaRendition"
      (id,"mediaId",purpose,width,height,"objectKey","createdAt")
      SELECT id,id,'DETAIL_MD',800,800,id || '.webp',now() FROM pg_temp."Product"`;
  });
  afterAll(async () => { await db?.$disconnect(); });

  function lookup(body: unknown) {
    const request = parseTorobProductRequest(body, origin);
    if (!request) throw new Error('Invalid fixture request');
    return service.products(request, origin, origin);
  }
  async function detail(urls: string[], expected: string[]) {
    const result = await lookup({ page_urls: urls });
    expect(result.total).toBe(expected.length);
    expect(result.products.map(item => item.page_unique).sort()).toEqual(expected);
  }

  it('selects the first stocked variant in catalog order or the first active when sold out', async () => {
    await detail([bare], ['a']);
    await detail([alias + '/'], ['a']);
    await detail([other], ['z']);
  });

  it('respects explicit sibling identity, aliases and duplicate batch selectors', async () => {
    await detail([bare + '?variant=b'], ['b']);
    await detail([alias + '?variant=empty'], ['empty']);
    await detail([bare, bare, bare + '?variant=a', alias + '?variant=b', other], ['a', 'b', 'z']);
    const result = await lookup({ page_uniques: ['a', 'b', 'a', 'off', 'hidden', 'missing'] });
    expect(result.total).toBe(2);
    expect(result.products.map(item => item.page_unique).sort()).toEqual(['a', 'b']);
  });

  it('never falls back from an invalid, hidden or mismatched selector', async () => {
    await detail(['', 'unknown', 'off', 'disabled', 'z', 'a&variant=b', 'a&other=x']
      .map(id => bare + '?variant=' + id).concat(origin + '/products/hidden',
        origin + '/products/hidden?variant=hidden', origin + '/products/missing'), []);
  });

  it('round-trips every listed and cursor product by both identifiers', async () => {
    for (const body of [{ page: 1, sort: 'date_added_desc' }, { page: 1, sort: 'date_updated_desc' },
      { sort: 'product_id_desc' }]) {
      const list = await lookup(body);
      expect(list.total).toBe('page' in body ? 5 : null);
      expect(list.products.map(item => item.page_unique).sort()).toEqual(['a', 'b', 'empty', 'y', 'z']);
      for (const item of list.products) {
        for (const query of [{ page_urls: [item.page_url] }, { page_uniques: [item.page_unique] }]) {
          const result = await lookup(query);
          expect(result.total).toBe(1);
          expect(result.products).toEqual([item]);
        }
      }
    }
  });
});
