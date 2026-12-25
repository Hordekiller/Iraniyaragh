import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compareSchema, compareCatalog, witnessSql } from './verify-schema-reparse.mjs';
const pairs=JSON.parse(readFileSync(new URL('./pg18-schema-reparse-pairs.json',import.meta.url),'utf8'));
const schema=(which, entries=pairs)=>entries.flatMap(p=>['CREATE TABLE public."'+p.table+'" (',p[which],');']).join('\n');
const catalog=(which,entries=pairs)=>entries.map(p=>JSON.stringify({
  kind:p.kind,table:p.table,name:p.name,validated:true,
  definition:p.kind==='constraint'?p[which].replace(/^    CONSTRAINT (?:"[^"]+"|\w+) /,'').replace(/,$/,''):p[which].replace(/;$/,'')
})).join('\n');

test('all exact observed pairs pass; unknown, missing, duplicated and reordered changes fail',()=>{
  const a=schema('source'),b=schema('restored');
  compareSchema(a,b);
  assert.throws(()=>compareSchema(a,b.replace('9999999999','9999999998')));
  assert.throws(()=>compareSchema(a,schema('restored',pairs.slice(1))));
  assert.throws(()=>compareSchema(a,b.replace('CreditSaleReturn','OtherReturn')));
  assert.throws(()=>compareSchema(a,b.replace('door_attachment_bounds','different')));
  assert.throws(()=>compareSchema(schema('source',[...pairs,pairs[0]]),schema('restored',[...pairs,pairs[0]])));
  assert.throws(()=>compareSchema(a,schema('restored',[...pairs].reverse())));
  assert.throws(()=>compareSchema(a,a));
});

test('catalog identity, exact definitions, validation state and count are checked',()=>{
  const a=catalog('source'), b=catalog('restored');
  compareCatalog(a,b);
  assert.throws(()=>compareCatalog(a,b.replace('"validated":true','"validated":false')));
  assert.throws(()=>compareCatalog(a,b.replace('9999999999','9999999998')));
  assert.throws(()=>compareCatalog(a,catalog('restored',pairs.slice(1))));
  assert.throws(()=>compareCatalog(a,b+'\n'+b.split('\n')[0]));
});

test('witness SQL contains NULL, membership, nonmembership, ALL and three-valued AND',()=>{
  const w=witnessSql();
  assert.equal((w.match(/FROM unnest/g)??[]).length,20);
  for(const term of ['image/jpeg','image/png','image/webp','application/pdf','NULL::text','__not_a_member__','<> ALL','IS NOT DISTINCT FROM','NULL::boolean','CROSS JOIN']) assert(w.includes(term));
});
