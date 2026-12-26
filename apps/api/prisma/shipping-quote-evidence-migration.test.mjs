import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = new URL("./migrations/20261222195000_shipping_quote_evidence_persistence/migration.sql", import.meta.url);

test("dynamic quote persistence is additive and legacy mode remains nullable", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /ADD COLUMN "mode" "ShippingQuoteMode";/u);
  assert.doesNotMatch(sql, /UPDATE\s+"ShippingQuote"\s+SET/iu);
  assert.match(sql, /"fingerprintVersion" = 1/u);
  assert.match(sql, /"providerReferenceHash" ~ '\^\[a-f0-9\]\{64\}\$'/u);
  assert.match(sql, /"issuedAt" \+ INTERVAL '15 minutes'/u);
});
test("evidence lifecycle uses deferred atomic validation and order retention, not broad cascade deletion", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /ON DELETE SET NULL ON UPDATE CASCADE/u);
  assert.match(sql, /ON DELETE RESTRICT ON UPDATE CASCADE/u);
  assert.match(sql, /DEFERRABLE INITIALLY DEFERRED/u);
  assert.match(sql, /Dynamic consumption requires atomic valid order evidence/u);
  assert.match(sql, /DELETE FROM "ShippingQuoteEvidence" WHERE id = NEW.id/u);
  assert.match(sql, /Orphaned shipping quote evidence/u);
  assert.match(sql, /Consumed shipping evidence is immutable/u);
});
