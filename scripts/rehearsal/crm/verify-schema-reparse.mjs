import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const pairs = JSON.parse(readFileSync(new URL('./pg18-schema-reparse-pairs.json', import.meta.url), 'utf8'));
assert.equal(pairs.length, 31, 'closed PG18.6 mismatch set');
const identity = p => [p.kind, p.table, p.name].join(':');
const byId = new Map(pairs.map(p => [identity(p), p]));
assert.equal(byId.size, 31);
const lines = s => s.split('\n');
const definition = (line, kind) => kind === 'constraint'
  ? line.replace(/^    CONSTRAINT (?:"[^"]+"|\w+) /, '').replace(/,$/, '')
  : line.replace(/;$/, '');

// Raw equality is preferred. Only the complete exact set of observed
// PostgreSQL 18.6 parser round-trip differences may proceed to the live proof.
export function compareSchema(source, restored) {
  const a = lines(source), b = lines(restored);
  assert.equal(a.length,b.length,'schema line count changed');
  const seen = new Set();
  let owner = null;
  for (let i=0; i<a.length; i++) {
    const table = a[i].match(/^CREATE TABLE public\.(?:"([^"]+)"|(\w+)) \($/);
    if (table) owner = table[1] ?? table[2];
    if (a[i] === b[i]) continue;
    const possible = pairs.filter(p => p.source === a[i] && p.restored === b[i]);
    assert.equal(possible.length,1,'unproven schema change at line '+(i+1));
    const p=possible[0];
    if (p.kind === 'constraint') assert.equal(owner,p.table,'unexpected owning table');
    else assert.match(a[i], / ON public\."InvoicePdfRenderJob" USING btree /);
    assert(!seen.has(identity(p)),'duplicate schema proof pair');
    seen.add(identity(p));
  }
  assert.equal(seen.size,pairs.length,'missing expected schema pairs');
  console.log('Exact 31 positional source/restored SQL pairs and owning tables verified.');
}

export function compareCatalog(source, restored) {
  const parse = s => {
    const parsed = s.trimEnd().split('\n').map(x=>JSON.parse(x));
    const entries = new Map(parsed.map(x=>[identity(x),x]));
    assert.equal(entries.size,parsed.length,'duplicate catalog identity');
    return entries;
  };
  const a=parse(source), b=parse(restored);
  assert.equal(a.size,b.size,'catalog size changed');
  const seen=new Set();
  for (const [id,x] of a) {
    const y=b.get(id);
    assert(y,'catalog object missing: '+id);
    if (x.definition===y.definition) {
      assert.deepEqual(x,y,'catalog metadata changed: '+id);
      continue;
    }
    const p=byId.get(id);
    assert(p,'unproven catalog definition mismatch: '+id);
    const {definition:xd,...xm}=x;
    const {definition:yd,...ym}=y;
    assert.deepEqual(xm,ym,'catalog metadata changed: '+id);
    assert.equal(xd,definition(p.source,p.kind),'unexpected catalog source definition: '+id);
    assert.equal(yd,definition(p.restored,p.kind),'unexpected catalog restored definition: '+id);
    seen.add(id);
  }
  assert.equal(seen.size,pairs.length,'missing expected catalog pairs');
  console.log('Exact 31 catalog definition pairs; all other catalog metadata and definitions match.');
}

// Witness every distinct exact array constant covered by the closed-set pairs,
// including actual member, nonmember, and NULL probes; also enumerate SQL's
// three-valued truth table for the only grouping change (AND associativity).
export function witnessSql() {
  const arrays=new Map();
  for (const p of pairs) {
    for (const m of p.source.matchAll(/\(\(ARRAY\[((?:'[A-Za-z0-9_.\/-]+'::character varying)(?:, '[A-Za-z0-9_.\/-]+'::character varying)*)\]\)::text\[\]\)/g)) {
      const values=[...m[1].matchAll(/'([A-Za-z0-9_.\/-]+)'/g)].map(x=>x[0]);
      const right='ARRAY['+values.map(v=>'('+v+'::character varying)::text').join(', ')+']';
      assert(p.restored.includes(right),'array conversion differs from witnessed literal');
      arrays.set(m[0],{values,right});
    }
  }
  assert.equal(arrays.size,20,'expected exact literal array witness count');
  const cases=[...arrays].map(([left,{values,right}]) =>
    '(SELECT bool_and(('+left+' IS NOT DISTINCT FROM '+right+') AND ((v = ANY ('+left+')) IS NOT DISTINCT FROM (v = ANY ('+right+'))) AND ((v <> ALL ('+left+')) IS NOT DISTINCT FROM (v <> ALL ('+right+')))) FROM unnest(ARRAY['+values.map(v=>v+'::text').join(',')+", '__not_a_member__'::text, NULL::text]) AS t(v))");
  cases.push("(SELECT bool_and(((a AND b) AND c) IS NOT DISTINCT FROM (a AND b AND c) AND (a AND (b AND c)) IS NOT DISTINCT FROM (a AND b AND c)) FROM (VALUES (true),(false),(NULL::boolean)) AS x(a) CROSS JOIN (VALUES (true),(false),(NULL::boolean)) AS y(b) CROSS JOIN (VALUES (true),(false),(NULL::boolean)) AS z(c))");
  return 'SELECT '+cases.join(' AND\n')+';\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode,a,b] = process.argv.slice(2);
  if(mode==='schema' && a && b) compareSchema(readFileSync(a,'utf8'),readFileSync(b,'utf8'));
  else if(mode==='catalog' && a && b) compareCatalog(readFileSync(a,'utf8'),readFileSync(b,'utf8'));
  else if(mode==='witness' && !a && !b) process.stdout.write(witnessSql());
  else throw Error('Usage: schema <source> <restored> | catalog <source> <restored> | witness');
}
