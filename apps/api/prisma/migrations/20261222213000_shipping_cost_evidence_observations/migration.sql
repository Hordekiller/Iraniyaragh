-- Additive one-package weighing, actual cost evidence and paid-allocation
-- observation only. No changes to order/payment/refund/invoice or fulfillment state.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TYPE "ShippingReconciliationRevisionStatus" AS ENUM ('OBSERVED');
CREATE TABLE "ShippingCostEvidenceRevision" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "fulfillmentId" TEXT NOT NULL,
  "shipmentId" TEXT,
  "revision" INTEGER NOT NULL,
  "packageCount" INTEGER NOT NULL,
  "goodsWeightGrams" INTEGER NOT NULL,
  "packagingWeightGrams" INTEGER NOT NULL,
  "grossWeightGrams" INTEGER NOT NULL,
  "outerLengthMm" INTEGER NOT NULL,
  "outerWidthMm" INTEGER NOT NULL,
  "outerHeightMm" INTEGER NOT NULL,
  "measuredAt" TIMESTAMP(3) NOT NULL,
  "weighingReference" VARCHAR(160) NOT NULL,
  "carrier" VARCHAR(80),
  "carrierCostRial" BIGINT,
  "carrierCostReference" VARCHAR(160),
  "carrierCostRecordedAt" TIMESTAMP(3),
  "packagingCostRial" BIGINT,
  "packagingCostReference" VARCHAR(160),
  "packagingCostRecordedAt" TIMESTAMP(3),
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingCostEvidenceRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingCostEvidenceRevision_measurement" CHECK (
    "revision" > 0 AND "packageCount" = 1 AND "goodsWeightGrams" > 0 AND "packagingWeightGrams" >= 0
    AND "grossWeightGrams"::bigint = "goodsWeightGrams"::bigint + "packagingWeightGrams"::bigint
    AND "outerLengthMm" > 0 AND "outerWidthMm" > 0 AND "outerHeightMm" > 0 AND "measuredAt" <= "createdAt"
    AND "weighingReference" ~ '[^[:space:]]' AND "reason" ~ '[^[:space:]]' AND "requestId" ~ '[^[:space:]]'
  ),
  CONSTRAINT "ShippingCostEvidenceRevision_carrier_cost" CHECK (
    ("carrier" IS NULL OR "carrier" ~ '[^[:space:]]') AND (
      ("carrierCostRial" IS NULL AND "carrierCostReference" IS NULL AND "carrierCostRecordedAt" IS NULL)
      OR ("carrierCostRial" IS NOT NULL AND "carrierCostRial" >= 0 AND "carrier" IS NOT NULL
          AND "carrierCostReference" IS NOT NULL AND "carrierCostReference" ~ '[^[:space:]]'
          AND "carrierCostRecordedAt" IS NOT NULL AND "carrierCostRecordedAt" BETWEEN "measuredAt" AND "createdAt")
    )
  ),
  CONSTRAINT "ShippingCostEvidenceRevision_packaging_cost" CHECK (
    ("packagingCostRial" IS NULL AND "packagingCostReference" IS NULL AND "packagingCostRecordedAt" IS NULL)
    OR ("packagingCostRial" IS NOT NULL AND "packagingCostRial" >= 0
        AND "packagingCostReference" IS NOT NULL AND "packagingCostReference" ~ '[^[:space:]]'
        AND "packagingCostRecordedAt" IS NOT NULL AND "packagingCostRecordedAt" BETWEEN "measuredAt" AND "createdAt")
  ),
  CONSTRAINT "ShippingCostEvidenceRevision_cost_sum" CHECK (
    "carrierCostRial" IS NULL OR "packagingCostRial" IS NULL OR "carrierCostRial"::numeric + "packagingCostRial" <= 9223372036854775807::numeric
  )
);
CREATE UNIQUE INDEX "ShippingCostEvidenceRevision_orderId_revision_key" ON "ShippingCostEvidenceRevision"("orderId", "revision");
CREATE INDEX "ShippingCostEvidenceRevision_fulfillmentId_idx" ON "ShippingCostEvidenceRevision"("fulfillmentId");
CREATE INDEX "ShippingCostEvidenceRevision_shipmentId_idx" ON "ShippingCostEvidenceRevision"("shipmentId");
CREATE INDEX "ShippingCostEvidenceRevision_actorId_createdAt_idx" ON "ShippingCostEvidenceRevision"("actorId", "createdAt");
ALTER TABLE "ShippingCostEvidenceRevision" ADD CONSTRAINT "ShippingCostEvidenceRevision_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingCostEvidenceRevision" ADD CONSTRAINT "ShippingCostEvidenceRevision_fulfillmentId_fkey" FOREIGN KEY ("fulfillmentId") REFERENCES "Fulfillment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingCostEvidenceRevision" ADD CONSTRAINT "ShippingCostEvidenceRevision_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingCostEvidenceRevision" ADD CONSTRAINT "ShippingCostEvidenceRevision_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ShippingReconciliationRevision" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "costEvidenceRevisionId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "ShippingReconciliationRevisionStatus" NOT NULL,
  "sourceQuoteId" TEXT NOT NULL,
  "sourceQuoteConsumedAt" TIMESTAMP(3) NOT NULL,
  "sourceShippingMethodCode" VARCHAR(64) NOT NULL,
  "sourceShippingPolicyRevision" VARCHAR(100) NOT NULL,
  "sourcePricePolicyRevision" VARCHAR(100) NOT NULL,
  "sourceOrderVersion" INTEGER NOT NULL,
  "sourceOrderGrandTotalRial" BIGINT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "sourcePaymentTransitionId" TEXT NOT NULL,
  "sourceOrderTransitionId" TEXT NOT NULL,
  "sourceGatewayEnvironment" VARCHAR(20) NOT NULL,
  "invoiceId" TEXT,
  "invoicePayloadHash" CHAR(64),
  "estimatedShippingRial" BIGINT NOT NULL,
  "shippingDiscountRial" BIGINT NOT NULL,
  "customerCollectedShippingRial" BIGINT NOT NULL,
  "actualCarrierCostRial" BIGINT NOT NULL,
  "actualPackagingCostRial" BIGINT NOT NULL,
  "actualShippingCostRial" BIGINT NOT NULL,
  "grossVarianceRial" BIGINT NOT NULL,
  "merchantFundingBeforeSettlementRial" BIGINT NOT NULL,
  "customerCollectedOverActualCostRial" BIGINT NOT NULL,
  "amountCapRial" BIGINT NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingReconciliationRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingReconciliationRevision_source" CHECK (
    "revision" > 0 AND "sourceOrderVersion" >= 0 AND "sourceOrderGrandTotalRial" > 0
    AND "sourceQuoteId" ~ '[^[:space:]]' AND "sourceQuoteConsumedAt" <= "createdAt"
    AND "sourceShippingMethodCode" ~ '[^[:space:]]' AND "sourceShippingPolicyRevision" ~ '[^[:space:]]' AND "sourcePricePolicyRevision" ~ '[^[:space:]]'
    AND "sourcePaymentTransitionId" ~ '[^[:space:]]' AND "sourceOrderTransitionId" ~ '[^[:space:]]'
    AND "sourceGatewayEnvironment" IN ('sandbox', 'live')
    AND (("invoiceId" IS NULL AND "invoicePayloadHash" IS NULL) OR ("invoiceId" IS NOT NULL AND "invoicePayloadHash" IS NOT NULL AND "invoicePayloadHash" ~ '^[0-9a-f]{64}$'))
    AND "reason" ~ '[^[:space:]]' AND "requestId" ~ '[^[:space:]]'
  ),
  CONSTRAINT "ShippingReconciliationRevision_amounts" CHECK (
    "amountCapRial" > 0
    AND "estimatedShippingRial" BETWEEN 0 AND "amountCapRial"
    AND "shippingDiscountRial" BETWEEN 0 AND "estimatedShippingRial"
    AND "customerCollectedShippingRial"::numeric = "estimatedShippingRial"::numeric - "shippingDiscountRial"
    AND "actualCarrierCostRial" BETWEEN 0 AND "amountCapRial"
    AND "actualPackagingCostRial" BETWEEN 0 AND "amountCapRial"
    AND "actualShippingCostRial" BETWEEN 0 AND "amountCapRial"
    AND "actualShippingCostRial"::numeric = "actualCarrierCostRial"::numeric + "actualPackagingCostRial"
    AND "grossVarianceRial"::numeric = "actualShippingCostRial"::numeric - "estimatedShippingRial"
    AND "merchantFundingBeforeSettlementRial"::numeric = greatest("actualShippingCostRial"::numeric - "customerCollectedShippingRial", 0)
    AND "customerCollectedOverActualCostRial"::numeric = greatest("customerCollectedShippingRial"::numeric - "actualShippingCostRial", 0)
  )
);
CREATE UNIQUE INDEX "ShippingReconciliationRevision_orderId_revision_key" ON "ShippingReconciliationRevision"("orderId", "revision");
CREATE INDEX "ShippingReconciliationRevision_costEvidenceRevisionId_idx" ON "ShippingReconciliationRevision"("costEvidenceRevisionId");
CREATE INDEX "ShippingReconciliationRevision_paymentId_idx" ON "ShippingReconciliationRevision"("paymentId");
CREATE INDEX "ShippingReconciliationRevision_invoiceId_idx" ON "ShippingReconciliationRevision"("invoiceId");
CREATE INDEX "ShippingReconciliationRevision_actorId_createdAt_idx" ON "ShippingReconciliationRevision"("actorId", "createdAt");
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_costEvidenceRevisionId_fkey" FOREIGN KEY ("costEvidenceRevisionId") REFERENCES "ShippingCostEvidenceRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "InvoiceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Lock the existing order row first, following the invoice/dispatch command
-- convention. No update is issued and no additional workflow state is created.
CREATE FUNCTION shipping_cost_evidence_validate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  order_row "Order"%ROWTYPE;
  fulfillment_row "Fulfillment"%ROWTYPE;
  shipment_row "Shipment"%ROWTYPE;
  prior_revision INTEGER;
BEGIN
  SELECT * INTO order_row FROM "Order" WHERE "id" = NEW."orderId" FOR UPDATE;
  IF NOT FOUND OR order_row."status" <> 'PAID' THEN RAISE EXCEPTION 'Cost evidence requires a paid order' USING ERRCODE = '23514'; END IF;
  SELECT * INTO fulfillment_row FROM "Fulfillment" WHERE "id" = NEW."fulfillmentId" AND "orderId" = NEW."orderId" FOR SHARE;
  IF NOT FOUND OR fulfillment_row."status" NOT IN ('READY_TO_SHIP','SHIPPED','DELIVERED') THEN
    RAISE EXCEPTION 'Cost evidence requires the existing prepared fulfillment' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO shipment_row FROM "Shipment" WHERE "orderId" = NEW."orderId";
  IF FOUND THEN
    IF shipment_row."fulfillmentId" <> NEW."fulfillmentId" OR NEW."shipmentId" IS DISTINCT FROM shipment_row."id"
      OR fulfillment_row."status" NOT IN ('SHIPPED','DELIVERED') OR (NEW."carrier" IS NOT NULL AND NEW."carrier" <> shipment_row."carrier") THEN
      RAISE EXCEPTION 'Cost evidence shipment identity or carrier disagrees with dispatch' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."shipmentId" IS NOT NULL OR fulfillment_row."status" <> 'READY_TO_SHIP' THEN
    RAISE EXCEPTION 'Pre-dispatch cost evidence cannot bind a nonexistent shipment' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(max("revision"), 0) INTO prior_revision FROM "ShippingCostEvidenceRevision" WHERE "orderId" = NEW."orderId";
  IF NEW."revision"::bigint <> prior_revision::bigint + 1 THEN RAISE EXCEPTION 'Cost evidence revision must append to the current order evidence' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_cost_evidence_validate_insert BEFORE INSERT ON "ShippingCostEvidenceRevision" FOR EACH ROW EXECUTE FUNCTION shipping_cost_evidence_validate();

CREATE FUNCTION shipping_reconciliation_validate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  order_row "Order"%ROWTYPE;
  evidence_row "ShippingCostEvidenceRevision"%ROWTYPE;
  fulfillment_row "Fulfillment"%ROWTYPE;
  shipment_row "Shipment"%ROWTYPE;
  quote_row "ShippingQuote"%ROWTYPE;
  payment_row "Payment"%ROWTYPE;
  invoice_row "InvoiceDocument"%ROWTYPE;
  prior_revision INTEGER;
  total_discount NUMERIC;
  shipping_discount NUMERIC;
BEGIN
  SELECT * INTO order_row FROM "Order" WHERE "id" = NEW."orderId" FOR UPDATE;
  IF NOT FOUND OR order_row."status" <> 'PAID' OR order_row."version" <> NEW."sourceOrderVersion"
    OR order_row."grandTotal" <> NEW."sourceOrderGrandTotalRial" OR order_row."shipping" <> NEW."estimatedShippingRial"
    OR order_row."shippingMethod" <> NEW."sourceShippingMethodCode" OR order_row."shippingPolicyRevision" <> NEW."sourceShippingPolicyRevision"
    OR order_row."pricePolicyRevision" <> NEW."sourcePricePolicyRevision" OR order_row."discount" < NEW."shippingDiscountRial"
    OR order_row."subtotal"::numeric + order_row."shipping" - order_row."discount" <> order_row."grandTotal" THEN
    RAISE EXCEPTION 'A current matching paid-order financial snapshot is required' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "DoorOrder" WHERE "id" = NEW."orderId")
    OR EXISTS (SELECT 1 FROM "ReceivableDocument" WHERE "orderId" = NEW."orderId")
    OR EXISTS (SELECT 1 FROM "OrderReturn" WHERE "orderId" = NEW."orderId")
    OR EXISTS (SELECT 1 FROM "CreditSaleReturn" WHERE "orderId" = NEW."orderId") THEN
    RAISE EXCEPTION 'Custom-door, credit or returned orders require a separate financial review' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO evidence_row FROM "ShippingCostEvidenceRevision" WHERE "id" = NEW."costEvidenceRevisionId" AND "orderId" = NEW."orderId";
  IF NOT FOUND OR evidence_row."carrierCostRial" IS DISTINCT FROM NEW."actualCarrierCostRial"
    OR evidence_row."packagingCostRial" IS DISTINCT FROM NEW."actualPackagingCostRial"
    OR EXISTS (SELECT 1 FROM "ShippingCostEvidenceRevision" e WHERE e."orderId" = NEW."orderId" AND e."revision" > evidence_row."revision") THEN
    RAISE EXCEPTION 'Current complete measured cost and dispatch evidence is required' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO fulfillment_row FROM "Fulfillment" WHERE "id" = evidence_row."fulfillmentId" AND "orderId" = NEW."orderId" FOR SHARE;
  IF NOT FOUND OR fulfillment_row."status" NOT IN ('READY_TO_SHIP','SHIPPED','DELIVERED') THEN RAISE EXCEPTION 'Current prepared fulfillment is required' USING ERRCODE = '23514'; END IF;
  SELECT * INTO shipment_row FROM "Shipment" WHERE "orderId" = NEW."orderId";
  IF FOUND THEN
    IF evidence_row."shipmentId" IS DISTINCT FROM shipment_row."id" OR evidence_row."fulfillmentId" <> shipment_row."fulfillmentId"
      OR shipment_row."carrier" IS DISTINCT FROM evidence_row."carrier" OR fulfillment_row."status" NOT IN ('SHIPPED','DELIVERED') THEN
      RAISE EXCEPTION 'Current dispatch must match the measured cost evidence' USING ERRCODE = '23514';
    END IF;
  ELSIF evidence_row."shipmentId" IS NOT NULL OR fulfillment_row."status" <> 'READY_TO_SHIP' THEN
    RAISE EXCEPTION 'Current dispatch evidence is missing' USING ERRCODE = '23514';
  END IF;
  -- Quote IDs are a historical snapshot, not an FK to an expirable cart. At
  -- observation the source quote must still exist, consumed by this order.
  SELECT * INTO quote_row FROM "ShippingQuote" WHERE "id" = NEW."sourceQuoteId" AND "orderId" = NEW."orderId" FOR SHARE;
  IF NOT FOUND OR quote_row."consumedAt" IS DISTINCT FROM NEW."sourceQuoteConsumedAt" OR quote_row."shippingDiscount" IS NULL
    OR quote_row."shippingDiscount" <> NEW."shippingDiscountRial" OR quote_row."amount" <> NEW."estimatedShippingRial"
    OR quote_row."customerId" <> order_row."customerId" OR quote_row."subtotal" <> order_row."subtotal" OR quote_row."promotionDiscount" <> order_row."discount"
    OR quote_row."methodCode" <> NEW."sourceShippingMethodCode" OR quote_row."methodTitle" <> order_row."shippingMethodTitle"
    OR quote_row."policyRevision" <> NEW."sourceShippingPolicyRevision" OR quote_row."pricePolicyRevision" <> NEW."sourcePricePolicyRevision" THEN
    RAISE EXCEPTION 'Original consumed quote and explicit shipping-only discount allocation are required' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "PromotionRedemption" WHERE "orderId" = NEW."orderId" AND ("status" <> 'CONFIRMED' OR "refundedDiscount" <> 0 OR "customerId" <> order_row."customerId")) THEN
    RAISE EXCEPTION 'The original promotion allocation is not settled and intact' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum("discountAmount"),0), COALESCE(sum("shippingDiscount"),0) INTO total_discount, shipping_discount FROM "PromotionRedemption" WHERE "orderId" = NEW."orderId";
  IF total_discount <> order_row."discount" OR shipping_discount <> NEW."shippingDiscountRial" THEN RAISE EXCEPTION 'Promotion evidence does not reconcile with paid shipping allocation' USING ERRCODE = '23514'; END IF;
  SELECT * INTO payment_row FROM "Payment" WHERE "id" = NEW."paymentId" AND "orderId" = NEW."orderId" FOR SHARE;
  IF NOT FOUND OR payment_row."status" <> 'PAID' OR payment_row."provider" <> 'zarinpal' OR payment_row."amount" <> order_row."grandTotal"
    OR payment_row."refundedAmount" <> 0 OR payment_row."referenceId" IS NULL OR payment_row."referenceId" !~ '[^[:space:]]'
    OR payment_row."gatewayEnvironment" <> NEW."sourceGatewayEnvironment"
    OR EXISTS (SELECT 1 FROM "Payment" p WHERE p."orderId" = NEW."orderId" AND p."id" <> NEW."paymentId" AND p."status" IN ('PENDING','PAID','PARTIALLY_REFUNDED','REFUNDED'))
    OR EXISTS (SELECT 1 FROM "Refund" r JOIN "Payment" p ON p."id" = r."paymentId" WHERE p."orderId" = NEW."orderId")
    OR NOT EXISTS (SELECT 1 FROM "PaymentTransition" p WHERE p."id" = NEW."sourcePaymentTransitionId" AND p."paymentId" = NEW."paymentId" AND p."from" = 'PENDING' AND p."to" = 'PAID' AND p."reason" = 'GATEWAY_VERIFIED')
    OR NOT EXISTS (SELECT 1 FROM "OrderTransition" o WHERE o."id" = NEW."sourceOrderTransitionId" AND o."orderId" = NEW."orderId" AND o."from" = 'PENDING_PAYMENT' AND o."to" = 'PAID' AND o."reason" = 'PAYMENT_VERIFIED') THEN
    RAISE EXCEPTION 'A single exact verified paid gateway allocation without refunds or unresolved attempts is required' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO invoice_row FROM "InvoiceDocument" WHERE "orderId" = NEW."orderId";
  IF FOUND THEN
    -- InvoiceDocument.shipping is net shipping after the original shipping-only
    -- discount (invoice-draft quotation), not gross Order.shipping.
    IF NEW."invoiceId" IS DISTINCT FROM invoice_row."id" OR NEW."invoicePayloadHash" IS DISTINCT FROM invoice_row."payloadHash"
      OR invoice_row."customerId" <> order_row."customerId" OR invoice_row."shipping" <> NEW."customerCollectedShippingRial" OR invoice_row."grandTotal" <> order_row."grandTotal" THEN
      RAISE EXCEPTION 'Issued invoice net shipping or immutable evidence does not match' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."invoiceId" IS NOT NULL OR NEW."invoicePayloadHash" IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice evidence must refer to the issued order document' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(max("revision"), 0) INTO prior_revision FROM "ShippingReconciliationRevision" WHERE "orderId" = NEW."orderId";
  IF NEW."revision"::bigint <> prior_revision::bigint + 1 THEN RAISE EXCEPTION 'Reconciliation revision must append to current order observation' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_reconciliation_validate_insert BEFORE INSERT ON "ShippingReconciliationRevision" FOR EACH ROW EXECUTE FUNCTION shipping_reconciliation_validate();

CREATE FUNCTION shipping_cost_observation_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Shipping cost evidence and observations are immutable; append a new revision' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER shipping_cost_evidence_immutable BEFORE UPDATE OR DELETE ON "ShippingCostEvidenceRevision" FOR EACH ROW EXECUTE FUNCTION shipping_cost_observation_immutable();
CREATE TRIGGER shipping_reconciliation_immutable BEFORE UPDATE OR DELETE ON "ShippingReconciliationRevision" FOR EACH ROW EXECUTE FUNCTION shipping_cost_observation_immutable();
COMMIT;
