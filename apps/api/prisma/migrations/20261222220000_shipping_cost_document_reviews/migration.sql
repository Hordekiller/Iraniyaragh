-- Independent documentary reviews, never provider verification or money authorization.
-- Historical observations retain a nullable link; all future inserts must bind
-- exactly the latest accepted review of the current immutable measurement.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TYPE "ShippingCostEvidenceReviewStatus" AS ENUM ('STAFF_DOCUMENTS_ATTESTED','REJECTED');
CREATE TABLE "ShippingCarrierReceiptClaim" (
  "keyHash" CHAR(64) PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "firstEvidenceId" TEXT NOT NULL,
  "carrier" VARCHAR(80) NOT NULL,
  "receiptIdentifier" VARCHAR(128) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingCarrierReceiptClaim_identity" CHECK (
    "keyHash" ~ '^[0-9a-f]{64}$' AND "receiptIdentifier" ~ '^[A-Z0-9][A-Z0-9._:-]{0,127}$'
    AND "carrier" ~ '[^[:space:]]' AND "requestId" ~ '[^[:space:]]'
  ),
  CONSTRAINT "ShippingCarrierReceiptClaim_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingCarrierReceiptClaim_firstEvidenceId_fkey" FOREIGN KEY ("firstEvidenceId") REFERENCES "ShippingCostEvidenceRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingCarrierReceiptClaim_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ShippingCarrierReceiptClaim_orderId_idx" ON "ShippingCarrierReceiptClaim"("orderId");
CREATE INDEX "ShippingCarrierReceiptClaim_firstEvidenceId_idx" ON "ShippingCarrierReceiptClaim"("firstEvidenceId");
CREATE INDEX "ShippingCarrierReceiptClaim_actorId_createdAt_idx" ON "ShippingCarrierReceiptClaim"("actorId","createdAt");

CREATE TABLE "ShippingCostEvidenceReview" (
  "id" TEXT PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "evidenceRevisionId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "ShippingCostEvidenceReviewStatus" NOT NULL,
  "carrierReceiptKeyHash" CHAR(64),
  "reviewReference" VARCHAR(160),
  "documentsInspected" BOOLEAN NOT NULL,
  "nonOverlappingCostsConfirmed" BOOLEAN NOT NULL,
  "documentedZeroConfirmed" BOOLEAN NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "commandKeyHash" CHAR(64) NOT NULL,
  "commandFingerprint" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingCostEvidenceReview_fields" CHECK (
    "revision" > 0 AND "commandKeyHash" ~ '^[0-9a-f]{64}$' AND "commandFingerprint" ~ '^[0-9a-f]{64}$'
    AND "reason" ~ '[^[:space:]]' AND "requestId" ~ '[^[:space:]]'
    AND ("reviewReference" IS NULL OR "reviewReference" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$')
    AND (("status" = 'STAFF_DOCUMENTS_ATTESTED' AND "carrierReceiptKeyHash" IS NOT NULL AND "reviewReference" IS NOT NULL
       AND "documentsInspected" AND "nonOverlappingCostsConfirmed")
      OR ("status" = 'REJECTED' AND "carrierReceiptKeyHash" IS NULL AND NOT "documentsInspected"
       AND NOT "nonOverlappingCostsConfirmed" AND NOT "documentedZeroConfirmed"))
  ),
  CONSTRAINT "ShippingCostEvidenceReview_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingCostEvidenceReview_evidenceRevisionId_fkey" FOREIGN KEY ("evidenceRevisionId") REFERENCES "ShippingCostEvidenceRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingCostEvidenceReview_carrierReceiptKeyHash_fkey" FOREIGN KEY ("carrierReceiptKeyHash") REFERENCES "ShippingCarrierReceiptClaim"("keyHash") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingCostEvidenceReview_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ShippingCostEvidenceReview_evidenceRevisionId_revision_key" ON "ShippingCostEvidenceReview"("evidenceRevisionId","revision");
CREATE UNIQUE INDEX "ShippingCostEvidenceReview_actorId_commandKeyHash_key" ON "ShippingCostEvidenceReview"("actorId","commandKeyHash");
CREATE INDEX "ShippingCostEvidenceReview_orderId_idx" ON "ShippingCostEvidenceReview"("orderId");
CREATE INDEX "ShippingCostEvidenceReview_carrierReceiptKeyHash_idx" ON "ShippingCostEvidenceReview"("carrierReceiptKeyHash");
CREATE INDEX "ShippingCostEvidenceReview_actorId_createdAt_idx" ON "ShippingCostEvidenceReview"("actorId","createdAt");
ALTER TABLE "ShippingReconciliationRevision" ADD COLUMN "costEvidenceReviewId" TEXT;
CREATE UNIQUE INDEX "ShippingReconciliationRevision_costEvidenceReviewId_key" ON "ShippingReconciliationRevision"("costEvidenceReviewId");
ALTER TABLE "ShippingReconciliationRevision" ADD CONSTRAINT "ShippingReconciliationRevision_costEvidenceReviewId_fkey"
  FOREIGN KEY ("costEvidenceReviewId") REFERENCES "ShippingCostEvidenceReview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve the exact recorded carrier bytes, never accept a different supplied
-- carrier or fold aliases; receipt identity must be canonical uppercase ASCII.
-- JSON array framing avoids collision through separator ambiguity.
CREATE FUNCTION shipping_carrier_receipt_key(carrier TEXT, receipt_identifier TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('SHIPPING_CARRIER_RECEIPT_V1',carrier,receipt_identifier)::text,'UTF8')),'hex');
$$;

CREATE FUNCTION shipping_cost_review_current(order_id TEXT, evidence_id TEXT, reviewer_id TEXT)
RETURNS "ShippingCostEvidenceRevision" LANGUAGE plpgsql AS $$
DECLARE o "Order"%ROWTYPE; e "ShippingCostEvidenceRevision"%ROWTYPE; f "Fulfillment"%ROWTYPE; s "Shipment"%ROWTYPE;
BEGIN
  SELECT * INTO o FROM "Order" WHERE "id"=order_id FOR UPDATE;
  IF NOT FOUND OR o."status"<>'PAID' THEN RAISE EXCEPTION 'Document review requires a current paid order' USING ERRCODE='23514'; END IF;
  SELECT * INTO e FROM "ShippingCostEvidenceRevision" WHERE "id"=evidence_id AND "orderId"=order_id;
  IF NOT FOUND OR e."actorId"=reviewer_id OR EXISTS (SELECT 1 FROM "ShippingCostEvidenceRevision" newer WHERE newer."orderId"=order_id AND newer."revision">e."revision") THEN
    RAISE EXCEPTION 'Document review requires latest measurement and independent reviewer' USING ERRCODE='23514';
  END IF;
  SELECT * INTO f FROM "Fulfillment" WHERE "id"=e."fulfillmentId" AND "orderId"=order_id FOR SHARE;
  IF NOT FOUND OR f."status" NOT IN ('READY_TO_SHIP','SHIPPED','DELIVERED') THEN RAISE EXCEPTION 'Document review requires current prepared fulfillment' USING ERRCODE='23514'; END IF;
  SELECT * INTO s FROM "Shipment" WHERE "orderId"=order_id;
  IF FOUND THEN
    IF e."shipmentId" IS DISTINCT FROM s."id" OR e."fulfillmentId"<>s."fulfillmentId" OR e."carrier" IS DISTINCT FROM s."carrier" OR f."status" NOT IN ('SHIPPED','DELIVERED') THEN
      RAISE EXCEPTION 'Document review must bind current dispatch and carrier' USING ERRCODE='23514';
    END IF;
  ELSIF e."shipmentId" IS NOT NULL OR f."status"<>'READY_TO_SHIP' THEN RAISE EXCEPTION 'Document review shipment does not match' USING ERRCODE='23514'; END IF;
  RETURN e;
END;
$$;

CREATE FUNCTION shipping_carrier_receipt_claim_validate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE e "ShippingCostEvidenceRevision"%ROWTYPE;
BEGIN
  e:=shipping_cost_review_current(NEW."orderId",NEW."firstEvidenceId",NEW."actorId");
  IF e."carrier" IS NULL OR e."carrierCostRial" IS NULL OR e."carrierCostReference" IS NULL
    OR NEW."carrier" IS DISTINCT FROM e."carrier" OR NEW."keyHash" <> shipping_carrier_receipt_key(e."carrier",NEW."receiptIdentifier") THEN
    RAISE EXCEPTION 'Carrier receipt claim must bind recorded carrier and known documented cost' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_carrier_receipt_claim_validate_insert BEFORE INSERT ON "ShippingCarrierReceiptClaim" FOR EACH ROW EXECUTE FUNCTION shipping_carrier_receipt_claim_validate();
CREATE FUNCTION shipping_carrier_receipt_claim_has_review() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM "ShippingCostEvidenceReview" WHERE "carrierReceiptKeyHash"=NEW."keyHash" AND "orderId"=NEW."orderId"
   AND "evidenceRevisionId"=NEW."firstEvidenceId" AND "actorId"=NEW."actorId" AND "status"='STAFF_DOCUMENTS_ATTESTED') THEN
   RAISE EXCEPTION 'Receipt claim requires its original attested review in the same transaction' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER shipping_carrier_receipt_claim_has_review AFTER INSERT ON "ShippingCarrierReceiptClaim"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shipping_carrier_receipt_claim_has_review();

CREATE FUNCTION shipping_cost_evidence_review_validate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE e "ShippingCostEvidenceRevision"%ROWTYPE; claim "ShippingCarrierReceiptClaim"%ROWTYPE; prior_revision INTEGER;
BEGIN
 e:=shipping_cost_review_current(NEW."orderId",NEW."evidenceRevisionId",NEW."actorId");
 SELECT COALESCE(max("revision"),0) INTO prior_revision FROM "ShippingCostEvidenceReview" WHERE "evidenceRevisionId"=e."id";
 IF NEW."revision"::bigint<>prior_revision::bigint+1 THEN RAISE EXCEPTION 'Document review must append to current review' USING ERRCODE='23514'; END IF;
 IF NEW."status"='STAFF_DOCUMENTS_ATTESTED' THEN
   SELECT * INTO claim FROM "ShippingCarrierReceiptClaim" WHERE "keyHash"=NEW."carrierReceiptKeyHash";
   IF NOT FOUND OR claim."orderId"<>NEW."orderId" OR claim."carrier" IS DISTINCT FROM e."carrier"
      OR e."carrierCostRial" IS NULL OR e."packagingCostRial" IS NULL OR e."carrierCostReference" IS NULL OR e."packagingCostReference" IS NULL
      OR NEW."documentedZeroConfirmed" IS DISTINCT FROM (e."carrierCostRial"=0 OR e."packagingCostRial"=0) THEN
     RAISE EXCEPTION 'Independent attestation requires known documented nonoverlapping cost and exact receipt claim' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_cost_evidence_review_validate_insert BEFORE INSERT ON "ShippingCostEvidenceReview" FOR EACH ROW EXECUTE FUNCTION shipping_cost_evidence_review_validate();
CREATE TRIGGER shipping_cost_evidence_review_immutable BEFORE UPDATE OR DELETE ON "ShippingCostEvidenceReview" FOR EACH ROW EXECUTE FUNCTION shipping_cost_observation_immutable();
CREATE TRIGGER shipping_carrier_receipt_claim_immutable BEFORE UPDATE OR DELETE ON "ShippingCarrierReceiptClaim" FOR EACH ROW EXECUTE FUNCTION shipping_cost_observation_immutable();

CREATE FUNCTION shipping_reconciliation_review_required() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE e "ShippingCostEvidenceRevision"%ROWTYPE; r "ShippingCostEvidenceReview"%ROWTYPE; o "Order"%ROWTYPE;
BEGIN
 SELECT * INTO o FROM "Order" WHERE "id"=NEW."orderId" FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Observation order not found' USING ERRCODE='23514'; END IF;
 SELECT * INTO e FROM "ShippingCostEvidenceRevision" WHERE "id"=NEW."costEvidenceRevisionId" AND "orderId"=NEW."orderId";
 IF NOT FOUND OR EXISTS (SELECT 1 FROM "ShippingCostEvidenceRevision" newer WHERE newer."orderId"=NEW."orderId" AND newer."revision">e."revision") THEN
   RAISE EXCEPTION 'Observation requires current measurement' USING ERRCODE='23514';
 END IF;
 SELECT * INTO r FROM "ShippingCostEvidenceReview" WHERE "id"=NEW."costEvidenceReviewId" AND "orderId"=NEW."orderId" AND "evidenceRevisionId"=e."id";
 IF NOT FOUND OR r."status"<>'STAFF_DOCUMENTS_ATTESTED' OR r."actorId"=e."actorId"
   OR EXISTS (SELECT 1 FROM "ShippingCostEvidenceReview" newer WHERE newer."evidenceRevisionId"=e."id" AND newer."revision">r."revision") THEN
   RAISE EXCEPTION 'New observation requires exact latest independently attested cost review' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_reconciliation_review_required_insert BEFORE INSERT ON "ShippingReconciliationRevision" FOR EACH ROW EXECUTE FUNCTION shipping_reconciliation_review_required();
COMMIT;
