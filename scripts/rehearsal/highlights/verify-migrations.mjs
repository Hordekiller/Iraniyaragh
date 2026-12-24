import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [base, candidate, ...ledgers] = process.argv.slice(2);
assert(base && candidate && ledgers.length === 2, 'Usage: verify-migrations <base migrations> <candidate migrations> <base ledger> <candidate ledger>');
const rows = root => readdirSync(root, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name).sort().map(name => [name, createHash('sha256').update(readFileSync(join(root,name,'migration.sql'))).digest('hex')]);
const old = rows(base), next = rows(candidate);
assert.equal(old.length,119);
assert.deepEqual(next.slice(0,old.length),old,'Existing migration ledger must remain byte-identical');
assert.deepEqual(next.slice(old.length).map(x=>x[0]),['20261223155000_homepage_highlights','20261223155100_highlight_video_scope','20261224153000_highlight_ready_metadata']);
for (const [index, ledger] of ledgers.entries()) {
  assert.deepEqual(readFileSync(ledger,'utf8').trim().split('\n'),(index===0?old:next).map(row=>row.join(':')),'Applied Prisma migration ledger differs from exact migration files');
}
console.log('119 previous + 3 additive migrations; exact checksums and completed ledger verified.');
