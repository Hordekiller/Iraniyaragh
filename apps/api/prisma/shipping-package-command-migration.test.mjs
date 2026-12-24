import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const sql = await readFile(new URL('./migrations/20261222200000_shipping_package_command_evidence/migration.sql', import.meta.url), 'utf8');
test('adds durable command evidence with actor and revision identity, cost provenance, and immutability', () => {
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /"ShippingPackageCommand_actorId_keyHash_key"/u);
  assert.match(sql, /"ShippingPackageCommand_revisionId_key"/u);
  assert.match(sql, /r\."actorId" = NEW\."actorId"/u);
  assert.match(sql, /\(r\."costRial" IS NULL\) = \(NEW\."costEvidenceReference" IS NULL\)/u);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "ShippingPackageCommand"/u);
  assert.doesNotMatch(sql, /\bINSERT\s+INTO\b/iu);
});
