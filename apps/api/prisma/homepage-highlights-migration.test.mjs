import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
const sql = await readFile(new URL('./migrations/20261223155000_homepage_highlights/migration.sql',import.meta.url),'utf8');
test('highlights migration is additive and protects media references',()=>{
  assert.match(sql,/REFERENCES "ProductMedia"\("id","state"\) ON DELETE RESTRICT ON UPDATE RESTRICT/u);
  assert.match(sql,/REFERENCES "HomepageHighlightConfig"\("id"\) ON DELETE CASCADE/u);
  assert.match(sql,/CHECK \("mediaState" = 'READY'\)/u);
  assert.match(sql,/CHECK \("id" = 'storefront'\)/u);
  assert.match(sql,/CHECK \(jsonb_typeof\("groups"\) = 'array'\)/u);
  assert.doesNotMatch(sql,/\bDROP\b|\bTRUNCATE\b/u);
});
