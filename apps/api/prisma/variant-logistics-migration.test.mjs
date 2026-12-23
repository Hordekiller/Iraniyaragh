import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "./migrations/20261222180000_variant_logistics_measurements/migration.sql",
  import.meta.url,
);

test("variant logistics migration expands nullable fields without rewriting all SKU rows", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /ADD COLUMN "lengthMm" INTEGER/u);
  assert.match(sql, /ADD COLUMN "logisticsMeasuredAt" TIMESTAMP\(3\)/u);
  assert.doesNotMatch(sql, /UPDATE\s+"ProductVariant"\s+SET/iu);
  assert.match(sql, /CHECK \(\s+"logisticsMeasuredAt" IS NULL OR/u);
  assert.match(sql, /NEW\."logisticsMeasuredAt" := NULL/u);
  assert.match(sql, /Conflicting logistics representations/u);
});
