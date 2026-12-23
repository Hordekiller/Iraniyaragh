import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = new URL("./migrations/20261222194000_variant_factory_packaging_evidence/migration.sql", import.meta.url);

test("factory packing migration is nullable and invalidates stale facts after existing unit logistics trigger", async () => {
  const sql = await readFile(migration, "utf8");
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /ADD COLUMN "factoryPackUnits" INTEGER/u);
  assert.match(sql, /ADD COLUMN "cartonContainsFactoryPacks" BOOLEAN/u);
  assert.doesNotMatch(sql, /UPDATE\s+"ProductVariant"\s+SET/iu);
  assert.match(sql, /"cartonContainsFactoryPacks" IS DISTINCT FROM TRUE/u);
  assert.match(sql, /"cartonUnits" % NULLIF\("factoryPackUnits", 0\)/u);
  assert.match(sql, /NEW\."inventoryUnit" IS DISTINCT FROM OLD\."inventoryUnit"/u);
  assert.match(sql, /NEW\."packingMeasuredAt" := NULL/u);
  assert.match(sql, /CREATE TRIGGER "ProductVariant_sync_packaging"/u);
});
