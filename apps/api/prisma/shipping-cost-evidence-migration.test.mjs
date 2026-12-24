import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
const sql = await readFile(new URL('./migrations/20261222213000_shipping_cost_evidence_observations/migration.sql', import.meta.url), 'utf8');
test('adds inactive immutable evidence/observations without old commerce writes', () => {
  assert.match(sql, /SET LOCAL lock_timeout = '5s'/u);
  assert.match(sql, /CREATE TYPE "ShippingReconciliationRevisionStatus" AS ENUM \('OBSERVED'\)/u);
  assert.match(sql, /CREATE TABLE "ShippingCostEvidenceRevision"/u);
  assert.match(sql, /CREATE TABLE "ShippingReconciliationRevision"/u);
  assert.doesNotMatch(sql, /\b(?:INSERT INTO|UPDATE|DELETE FROM|ALTER TABLE)\s+"(?:Order|Fulfillment|Shipment|Payment|Refund|InvoiceDocument|ShippingQuote|Cart)"/iu);
  assert.doesNotMatch(sql, /FOREIGN KEY \("sourceQuoteId"\)/u);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "ShippingCostEvidenceRevision"/u);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON "ShippingReconciliationRevision"/u);
});
test('requires exact measured, verified paid allocation and preserves invoice net shipping evidence', () => {
  assert.match(sql, /"packageCount" = 1/u);
  assert.match(sql, /quote_row\."shippingDiscount" IS NULL/u);
  assert.match(sql, /p\."reason" = 'GATEWAY_VERIFIED'/u);
  assert.match(sql, /o\."reason" = 'PAYMENT_VERIFIED'/u);
  assert.match(sql, /invoice_row\."shipping" <> NEW\."customerCollectedShippingRial"/u);
  assert.match(sql, /"grossVarianceRial"::numeric = "actualShippingCostRial"::numeric - "estimatedShippingRial"/u);
  assert.match(sql, /"merchantFundingBeforeSettlementRial"::numeric = greatest/u);
  assert.match(sql, /"customerCollectedOverActualCostRial"::numeric = greatest/u);
  assert.match(sql, /FOR UPDATE/u);
});
