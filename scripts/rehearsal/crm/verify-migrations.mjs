import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const [base, candidate, baseLedger, candidateLedger] = process.argv.slice(2);
assert(base && candidate && baseLedger && candidateLedger, 'Usage: verify-migrations <base migrations> <candidate migrations> <base ledger> <candidate ledger>');
const approved = [
  '20261225081000_newsletter_verified_consent',
  '20261225081100_newsletter_delivery',
  '20261225091000_sms_tracking_template',
  '20261225092000_sms_order_status_templates',
  '20261225093000_sms_delivery_receipts',
];
const rows = root => readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .map(entry => entry.name).sort()
  .map(name => [name, createHash('sha256').update(readFileSync(join(root, name, 'migration.sql'))).digest('hex')]);
const old = rows(base);
const next = rows(candidate);
assert.equal(old.length, 122, 'Wrong production migration baseline');
assert.deepEqual(next.slice(0, old.length), old, 'Previously applied migration bytes must remain unchanged');
assert.deepEqual(next.slice(old.length).map(row => row[0]), approved, 'Only approved additive CRM/SMS migrations are permitted in this rehearsal');
for (const [file, expected] of [[baseLedger, old], [candidateLedger, next]]) {
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n'), expected.map(row => row.join(':')), 'Applied migration ledger differs from exact migration source');
}
console.log('Exact baseline migration checksums and the five additive CRM/SMS migration checksums verified.');
