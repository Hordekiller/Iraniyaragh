import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL("./migrations/20261222193000_shipping_package_catalog/migration.sql", import.meta.url);
const sql = await readFile(migrationUrl, "utf8");

test("shipping package catalog is additive and contains no business seed data", () => {
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /CREATE TABLE "ShippingPackageRevision"/u);
  assert.doesNotMatch(sql, /\bINSERT\s+INTO\b/iu);
  assert.doesNotMatch(sql, /ALTER TABLE "(?:ProductVariant|ShippingMethod|ShippingQuote|Order|Payment|InvoiceDocument|Shipment)"/u);
  assert.match(sql, /"costRial" BIGINT,/u);
  assert.doesNotMatch(sql, /"costRial" BIGINT.*DEFAULT/iu);
});

test("shipping package revisions require valid measured physical values, classes and provenance", () => {
  for (const constraint of ["weight_capacity", "dimensions", "classes", "fragile", "cost", "evidence", "positive_revision", "code_format"]) {
    assert.match(sql, new RegExp(`CONSTRAINT "ShippingPackageRevision_${constraint}" CHECK`, "u"));
  }
  assert.match(sql, /count\(DISTINCT value\) FROM unnest\(classes\)/u);
  assert.match(sql, /CREATE UNIQUE INDEX "ShippingPackageRevision_code_revision_key"/u);
  assert.match(sql, /REFERENCES "User"\("id"\) ON DELETE RESTRICT/u);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "ShippingPackageRevision"/u);
});
