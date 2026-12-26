import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const sql = await readFile(new URL('./migrations/20261222210000_shipping_manual_tariff_revisions/migration.sql', import.meta.url), 'utf8');
test('manual tariff persistence is additive, unseeded, and independent of existing fixed tariffs', () => {
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  for (const table of ['Revision','Zone','Destination','Tier','Charge']) assert.match(sql, new RegExp(`CREATE TABLE "ShippingTariff${table}"`, 'u'));
  assert.doesNotMatch(sql, /\bINSERT\s+INTO\b/iu);
  assert.doesNotMatch(sql, /ALTER TABLE "(?:ShippingMethod|ShippingPackageRevision|DeliveryGeographyRevision|ShippingQuote|Order|Payment|InvoiceDocument)"/u);
});
test('tariff header seals a complete snapshot after child insertion; deferred root references prevent orphan commits', () => {
  assert.equal((sql.match(/DEFERRABLE INITIALLY DEFERRED/gu) ?? []).length, 2);
  assert.match(sql, /BEFORE INSERT ON "ShippingTariffRevision"/u);
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended/u);
  for (const table of ['Revision','Zone','Destination','Tier','Charge']) assert.match(sql, new RegExp(`BEFORE UPDATE OR DELETE ON "ShippingTariff${table}"`, 'u'));
  for (const table of ['Zone','Destination','Tier','Charge']) assert.match(sql, new RegExp(`BEFORE INSERT ON "ShippingTariff${table}"`, 'u'));
  assert.match(sql, /max\(t\."upperInclusiveGrams"\).*IS DISTINCT FROM NEW\."maxChargeableWeightGrams"/u);
  assert.match(sql, /::numeric \+ t\."rateRial" \+ separate_total > NEW\."maxQuoteAmountRial"/u);
  assert.match(sql, /sha256\(convert_to\(jsonb_build_array/u);
});
