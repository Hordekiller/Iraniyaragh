-- Additive dynamic quote notice evidence. No commercial policy or activation is seeded.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE "ShippingQuoteNoticeEvidence" (
  "quoteEvidenceId" TEXT PRIMARY KEY REFERENCES "ShippingQuoteEvidence"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "pricingMode" VARCHAR(16) NOT NULL CHECK ("pricingMode" = 'ESTIMATED'),
  "customerCommitment" VARCHAR(24) NOT NULL CHECK ("customerCommitment" IN ('STANDARD','FREE_GUARANTEED')),
  "policyRevision" VARCHAR(100) NOT NULL CHECK ("policyRevision" ~ '^[A-Za-z0-9._:-]{1,100}$'),
  "policySha256" CHAR(64) NOT NULL CHECK ("policySha256" ~ '^[a-f0-9]{64}$'),
  "locale" VARCHAR(16) NOT NULL CHECK ("locale" = 'fa-IR'),
  "title" VARCHAR(160) NOT NULL CHECK ("title" <> ''),
  "body" VARCHAR(2000) NOT NULL CHECK ("body" <> ''),
  "purpose" VARCHAR(32) NOT NULL CHECK ("purpose" = 'QUOTE_NOTICE_ONLY'),
  "ackRequired" BOOLEAN NOT NULL CHECK ("ackRequired"),
  "acknowledgedAt" TIMESTAMP(3),
  "ackActorId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "ackRequestId" VARCHAR(100),
  CHECK (("acknowledgedAt" IS NULL AND "ackActorId" IS NULL AND "ackRequestId" IS NULL)
    OR ("acknowledgedAt" IS NOT NULL AND "ackActorId" IS NOT NULL AND "ackRequestId" IS NOT NULL AND "ackRequestId" ~ '^[A-Za-z0-9._:-]{1,100}$'))
);
CREATE FUNCTION shipping_quote_notice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  q "ShippingQuote"%ROWTYPE;
  e "ShippingQuoteEvidence"%ROWTYPE;
  owner_id TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Unconsumed evidence pruning may cascade; direct notice deletion cannot
    -- erase a price-version acknowledgement. Consumed evidence itself is guarded.
    IF EXISTS (SELECT 1 FROM "ShippingQuoteEvidence" WHERE id=OLD."quoteEvidenceId") THEN
      RAISE EXCEPTION 'Shipping notice evidence cannot be independently deleted' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  SELECT * INTO e FROM "ShippingQuoteEvidence" WHERE id=NEW."quoteEvidenceId" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Quote evidence is required' USING ERRCODE='23514'; END IF;
  SELECT * INTO q FROM "ShippingQuote" WHERE id=e."quoteId" FOR UPDATE;
  IF NOT FOUND OR q."mode" IS DISTINCT FROM 'DYNAMIC' OR q."shippingDiscount" IS NULL OR q."shippingDiscount" < 0 OR q."shippingDiscount" > q.amount OR
     ((NEW."customerCommitment"='FREE_GUARANTEED') IS DISTINCT FROM (q.amount-q."shippingDiscount"=0)) THEN
    RAISE EXCEPTION 'Notice commitment must match the dynamic quote' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF q."consumedAt" IS NOT NULL OR q."orderId" IS NOT NULL OR e."orderId" IS NOT NULL OR NEW."acknowledgedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Quote notice must be recorded before order consumption' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW)-'acknowledgedAt'-'ackActorId'-'ackRequestId') IS DISTINCT FROM
     (to_jsonb(OLD)-'acknowledgedAt'-'ackActorId'-'ackRequestId') OR OLD."acknowledgedAt" IS NOT NULL OR
     NEW."acknowledgedAt" IS NULL OR q."orderId" IS NULL OR e."orderId" IS DISTINCT FROM q."orderId" OR
     q."consumedAt" IS DISTINCT FROM NEW."acknowledgedAt" OR NEW."acknowledgedAt" < e."issuedAt" OR NEW."acknowledgedAt" >= e."expiresAt" THEN
    RAISE EXCEPTION 'Notice acknowledgement must be linked once to order consumption' USING ERRCODE='23514';
  END IF;
  SELECT c."userId" INTO owner_id FROM "Order" o JOIN "Customer" c ON c.id=o."customerId" WHERE o.id=q."orderId";
  IF NOT FOUND OR NEW."ackActorId" IS DISTINCT FROM owner_id THEN
    RAISE EXCEPTION 'Notice acknowledgement owner mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_quote_notice_guard_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON "ShippingQuoteNoticeEvidence"
  FOR EACH ROW EXECUTE FUNCTION shipping_quote_notice_guard();
CREATE FUNCTION shipping_quote_notice_required_on_consume() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Every new dynamic order evidence linkage under this proposal must have
  -- its immutable notice and exact acknowledgement in the same transaction.
  IF EXISTS (SELECT 1 FROM "ShippingQuoteEvidence" e WHERE e.id=NEW.id AND e."orderId" IS NOT NULL) AND NOT EXISTS (
    SELECT 1 FROM "ShippingQuoteNoticeEvidence" n
    WHERE n."quoteEvidenceId"=NEW.id AND n."acknowledgedAt" IS NOT NULL
      AND n."ackRequired" AND n."purpose"='QUOTE_NOTICE_ONLY'
  ) THEN
    RAISE EXCEPTION 'Dynamic order evidence lacks the required notice acknowledgement' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER shipping_quote_notice_required_trigger
  AFTER UPDATE OF "orderId" ON "ShippingQuoteEvidence"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION shipping_quote_notice_required_on_consume();

CREATE INDEX "ShippingQuoteNoticeEvidence_ackActorId_idx" ON "ShippingQuoteNoticeEvidence"("ackActorId");

COMMIT;
