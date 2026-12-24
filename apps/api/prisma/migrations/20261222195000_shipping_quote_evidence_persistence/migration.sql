-- Additive, inactive storage. Null mode retains old fixed-rate behavior.
-- Do not populate dynamic quotes until the separate checkout integration is reviewed.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "ShippingQuoteMode" AS ENUM ('FIXED', 'DYNAMIC');
CREATE TYPE "ShippingEvidenceRateKind" AS ENUM ('MANUAL', 'PROVIDER');
ALTER TABLE "ShippingQuote" ADD COLUMN "mode" "ShippingQuoteMode";

-- Constrain JSON to canonical cost keys + positive decimal-string IRR. Never
-- store arbitrary provider payloads, PII or JSON numeric money.
CREATE FUNCTION shipping_evidence_charge_total(value JSONB) RETURNS NUMERIC
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  entry JSONB;
  key TEXT;
  amount_text TEXT;
  amount_value NUMERIC;
  total NUMERIC := 0;
  seen TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF jsonb_typeof(value) <> 'array' OR jsonb_array_length(value) NOT BETWEEN 1 AND 32 THEN
    RAISE EXCEPTION 'Invalid shipping cost evidence' USING ERRCODE = '23514';
  END IF;
  FOR entry IN SELECT jsonb_array_elements(value) LOOP
    IF jsonb_typeof(entry) <> 'object' OR NOT (entry ? 'key' AND entry ? 'amountRials') THEN
      RAISE EXCEPTION 'Invalid shipping cost evidence' USING ERRCODE = '23514';
    END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(entry)) <> 2 OR
       jsonb_typeof(entry->'key') <> 'string' OR jsonb_typeof(entry->'amountRials') <> 'string' THEN
      RAISE EXCEPTION 'Invalid shipping cost evidence' USING ERRCODE = '23514';
    END IF;
    key := entry->>'key';
    amount_text := entry->>'amountRials';
    IF NOT (key IN ('CARRIER_RATE', 'PACKAGING', 'INSURANCE') OR
        (key ~ '^ADDITIONAL:[A-Z0-9_-]{1,48}$' AND key NOT IN ('ADDITIONAL:CARRIER_RATE', 'ADDITIONAL:PACKAGING', 'ADDITIONAL:INSURANCE'))) OR
        key = ANY(seen) OR amount_text !~ '^[1-9][0-9]{0,18}$' THEN
      RAISE EXCEPTION 'Invalid shipping cost evidence' USING ERRCODE = '23514';
    END IF;
    seen := array_append(seen, key);
    amount_value := amount_text::NUMERIC;
    total := total + amount_value;
    IF amount_value > 9223372036854775807 OR total > 9223372036854775807 THEN
      RAISE EXCEPTION 'Shipping cost evidence exceeds storage limit' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF NOT ('CARRIER_RATE' = ANY(seen)) THEN
    RAISE EXCEPTION 'Carrier rate evidence is required' USING ERRCODE = '23514';
  END IF;
  RETURN total;
END;
$$;

CREATE FUNCTION shipping_evidence_classes_valid(value TEXT[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT cardinality(value) BETWEEN 1 AND 7
    AND array_position(value, NULL) IS NULL
    AND value <@ ARRAY['STANDARD','HEAVY','LONG','BULKY','FRAGILE','RESTRICTED','FREIGHT_ONLY']::TEXT[]
    AND (SELECT count(DISTINCT item) FROM unnest(value) AS t(item)) = cardinality(value)
    AND (SELECT array_agg(item ORDER BY item COLLATE "C") FROM unnest(value) AS t(item)) = value
$$;

CREATE TABLE "ShippingQuoteEvidence" (
  "id" TEXT NOT NULL,
  "quoteId" TEXT,
  "orderId" TEXT,
  "fingerprintVersion" INTEGER NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "tariffRevision" VARCHAR(100) NOT NULL,
  "packagingRevision" VARCHAR(100) NOT NULL,
  "carrierPolicyRevision" VARCHAR(100) NOT NULL,
  "geographyRevision" INTEGER NOT NULL,
  "originProvinceId" VARCHAR(40) NOT NULL,
  "originCityId" VARCHAR(40) NOT NULL,
  "destinationProvinceId" VARCHAR(40) NOT NULL,
  "destinationCityId" VARCHAR(40) NOT NULL,
  "rateKind" "ShippingEvidenceRateKind" NOT NULL,
  "tariffStartsAt" TIMESTAMP(3) NOT NULL,
  "tariffEndsAt" TIMESTAMP(3) NOT NULL,
  "providerCode" VARCHAR(64),
  "providerReferenceHash" CHAR(64),
  "providerExpiresAt" TIMESTAMP(3),
  "packageCode" VARCHAR(64) NOT NULL,
  "outerLengthMm" INTEGER NOT NULL,
  "outerWidthMm" INTEGER NOT NULL,
  "outerHeightMm" INTEGER NOT NULL,
  "tareGrams" BIGINT NOT NULL,
  "actualGrams" BIGINT NOT NULL,
  "volumetricGrams" BIGINT,
  "chargeableGrams" BIGINT NOT NULL,
  "shippingClasses" TEXT[] NOT NULL,
  "maxShippingRials" BIGINT NOT NULL,
  "costBreakdown" JSONB NOT NULL,
  CONSTRAINT "ShippingQuoteEvidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingQuoteEvidence_fingerprint" CHECK ("fingerprintVersion" = 1 AND "fingerprint" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "ShippingQuoteEvidence_revisions" CHECK (
    "tariffRevision" ~ '^[A-Za-z0-9._:-]{1,100}$' AND
    "packagingRevision" ~ '^[A-Za-z0-9._:-]{1,100}$' AND
    "carrierPolicyRevision" ~ '^[A-Za-z0-9._:-]{1,100}$' AND "geographyRevision" > 0
  ),
  CONSTRAINT "ShippingQuoteEvidence_geography" CHECK (
    "originProvinceId" ~ '^[A-Za-z0-9_-]{1,40}$' AND "originCityId" ~ '^[A-Za-z0-9_-]{1,40}$' AND
    "destinationProvinceId" ~ '^[A-Za-z0-9_-]{1,40}$' AND "destinationCityId" ~ '^[A-Za-z0-9_-]{1,40}$'
  ),
  CONSTRAINT "ShippingQuoteEvidence_rate_source" CHECK (
    ("rateKind" = 'MANUAL' AND "providerCode" IS NULL AND "providerReferenceHash" IS NULL AND "providerExpiresAt" IS NULL) OR
    ("rateKind" = 'PROVIDER' AND "providerCode" IS NOT NULL AND "providerCode" ~ '^[a-z][a-z0-9-]{0,63}$' AND
      "providerReferenceHash" IS NOT NULL AND "providerReferenceHash" ~ '^[a-f0-9]{64}$' AND "providerExpiresAt" IS NOT NULL)
  ),
  CONSTRAINT "ShippingQuoteEvidence_original_ttl" CHECK (
    "tariffStartsAt" <= "issuedAt" AND "issuedAt" < "expiresAt" AND
    "expiresAt" = LEAST("issuedAt" + INTERVAL '15 minutes', "tariffEndsAt", COALESCE("providerExpiresAt", "tariffEndsAt"))
  ),
  CONSTRAINT "ShippingQuoteEvidence_parcel" CHECK (
    "packageCode" ~ '^[a-z0-9][a-z0-9_-]{0,63}$' AND
    "outerLengthMm" > 0 AND "outerWidthMm" > 0 AND "outerHeightMm" > 0 AND
    "tareGrams" > 0 AND "actualGrams" > "tareGrams" AND "chargeableGrams" >= "actualGrams" AND
    ("volumetricGrams" IS NULL OR ("volumetricGrams" > 0 AND "chargeableGrams" >= "volumetricGrams")) AND
    shipping_evidence_classes_valid("shippingClasses")
  ),
  CONSTRAINT "ShippingQuoteEvidence_costs" CHECK (
    "maxShippingRials" > 0 AND shipping_evidence_charge_total("costBreakdown") <= "maxShippingRials"::NUMERIC
  ),
  CONSTRAINT "ShippingQuoteEvidence_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "ShippingQuote"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ShippingQuoteEvidence_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ShippingQuoteEvidence_quoteId_key" ON "ShippingQuoteEvidence"("quoteId");
CREATE UNIQUE INDEX "ShippingQuoteEvidence_orderId_key" ON "ShippingQuoteEvidence"("orderId");

-- Existing fixed quote writers are unaffected. A dynamic quote cannot be
-- retroactively re-labelled or modified except for its one-time consumption.
CREATE FUNCTION shipping_dynamic_quote_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."mode" IS DISTINCT FROM OLD."mode" THEN
    RAISE EXCEPTION 'Shipping quote mode is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD."mode" = 'DYNAMIC' THEN
    IF (to_jsonb(NEW) - 'consumedAt' - 'orderId') IS DISTINCT FROM (to_jsonb(OLD) - 'consumedAt' - 'orderId') OR
       (OLD."consumedAt" IS NOT NULL AND (NEW."consumedAt" IS DISTINCT FROM OLD."consumedAt" OR NEW."orderId" IS DISTINCT FROM OLD."orderId")) THEN
      RAISE EXCEPTION 'Dynamic quote evidence is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ShippingQuote_dynamic_guard" BEFORE UPDATE ON "ShippingQuote"
FOR EACH ROW EXECUTE FUNCTION shipping_dynamic_quote_guard();

-- Immutable evidence can only be attached to a fresh dynamic quote, linked
-- once to that quote's consumed order, or detached by quote deletion after
-- consumption. No duplicate customer, cart, address or gross amount columns.
CREATE FUNCTION shipping_quote_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  q "ShippingQuote"%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."quoteId" IS NULL OR NEW."orderId" IS NOT NULL THEN
      RAISE EXCEPTION 'Evidence must start on an unconsumed dynamic quote' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO q FROM "ShippingQuote" WHERE id = NEW."quoteId" FOR UPDATE;
    IF NOT FOUND OR q."mode" IS DISTINCT FROM 'DYNAMIC' OR q."consumedAt" IS NOT NULL OR q."orderId" IS NOT NULL THEN
      RAISE EXCEPTION 'Evidence must start on an unconsumed dynamic quote' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD."orderId" IS NOT NULL THEN
      RAISE EXCEPTION 'Consumed shipping evidence is immutable' USING ERRCODE = '23514';
    END IF;
    -- Deferred completeness check prevents independent deletion of evidence
    -- when its unconsumed dynamic quote remains; quote prune is allowed.
    RETURN OLD;
  END IF;

  IF (to_jsonb(NEW) - 'quoteId' - 'orderId') IS DISTINCT FROM (to_jsonb(OLD) - 'quoteId' - 'orderId') THEN
    RAISE EXCEPTION 'Shipping evidence is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."quoteId" IS NOT DISTINCT FROM OLD."quoteId" AND NEW."orderId" IS NOT DISTINCT FROM OLD."orderId" THEN
    RETURN NEW;
  END IF;
  IF OLD."quoteId" IS NOT NULL AND NEW."quoteId" = OLD."quoteId" AND OLD."orderId" IS NULL AND NEW."orderId" IS NOT NULL THEN
    SELECT * INTO q FROM "ShippingQuote" WHERE id = NEW."quoteId" FOR UPDATE;
    IF FOUND AND q."mode" = 'DYNAMIC' AND q."consumedAt" IS NOT NULL AND q."orderId" = NEW."orderId" THEN
      RETURN NEW;
    END IF;
  ELSIF OLD."quoteId" IS NOT NULL AND NEW."quoteId" IS NULL AND NEW."orderId" IS NOT DISTINCT FROM OLD."orderId"
       AND NOT EXISTS (SELECT 1 FROM "ShippingQuote" WHERE id = OLD."quoteId") THEN
    -- FK SET NULL runs after quote deletion. Consumed evidence retains its
    -- order; an unconsumed row is immediately removed by the cleanup trigger.
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid shipping evidence lifecycle transition' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "ShippingQuoteEvidence_immutable_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ShippingQuoteEvidence"
FOR EACH ROW EXECUTE FUNCTION shipping_quote_evidence_guard();

-- Existing unconsumed expiry pruning and cart/customer cascades keep working.
-- In particular, do not delete the evidence in a quote BEFORE DELETE trigger:
-- under immediate constraint checks the parent would still be visible.
-- FK SET NULL detaches only AFTER the quote disappears; cleanup removes
-- unconsumed evidence in the same statement, while consumed evidence stays.
CREATE FUNCTION shipping_quote_evidence_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."quoteId" IS NULL AND NEW."orderId" IS NULL THEN
    DELETE FROM "ShippingQuoteEvidence" WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "ShippingQuoteEvidence_cleanup_orphan" AFTER UPDATE OF "quoteId" ON "ShippingQuoteEvidence"
FOR EACH ROW EXECUTE FUNCTION shipping_quote_evidence_cleanup();

CREATE FUNCTION shipping_quote_evidence_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."mode" = 'DYNAMIC' AND OLD."consumedAt" IS NOT NULL AND
     NOT EXISTS (SELECT 1 FROM "ShippingQuoteEvidence" WHERE "quoteId" = OLD.id AND "orderId" = OLD."orderId") THEN
    RAISE EXCEPTION 'Consumed dynamic quote must retain order evidence' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "ShippingQuote_evidence_delete_guard" BEFORE DELETE ON "ShippingQuote"
FOR EACH ROW EXECUTE FUNCTION shipping_quote_evidence_delete_guard();

-- At transaction commit a dynamic marker must have complete, matching evidence.
-- The old fixed adapter can never consume a dynamic quote by setting consumedAt
-- and orderId alone: it does not attach the order evidence, so commit fails.
CREATE FUNCTION assert_shipping_quote_evidence(quote_id TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  q "ShippingQuote"%ROWTYPE;
  e "ShippingQuoteEvidence"%ROWTYPE;
  o "Order"%ROWTYPE;
BEGIN
  SELECT * INTO q FROM "ShippingQuote" WHERE id = quote_id;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO e FROM "ShippingQuoteEvidence" WHERE "quoteId" = q.id;
  IF q."mode" IS DISTINCT FROM 'DYNAMIC' THEN
    IF FOUND THEN RAISE EXCEPTION 'Fixed quote cannot have dynamic evidence' USING ERRCODE = '23514'; END IF;
    RETURN;
  END IF;
  IF NOT FOUND OR q."expiresAt" IS DISTINCT FROM e."expiresAt" OR
      q."addressHash" !~ '^[a-f0-9]{64}$' OR q."methodCode" !~ '^[a-z][a-z0-9-]{0,63}$' OR
      q."policyRevision" !~ '^[A-Za-z0-9._:-]{1,100}$' OR q."pricePolicyRevision" !~ '^[A-Za-z0-9._:-]{1,100}$' OR
      q."amount" <= 0 OR q."amount"::NUMERIC <> shipping_evidence_charge_total(e."costBreakdown") OR
      q."shippingDiscount" IS NULL OR
      q."promotionDiscount"::NUMERIC - q."shippingDiscount"::NUMERIC > q."subtotal"::NUMERIC OR
      q."promotionDiscount"::NUMERIC > q."subtotal"::NUMERIC + q."amount"::NUMERIC THEN
    RAISE EXCEPTION 'Dynamic quote requires matching complete evidence' USING ERRCODE = '23514';
  END IF;
  IF q."consumedAt" IS NULL THEN
    IF e."orderId" IS NOT NULL THEN
      RAISE EXCEPTION 'Unconsumed dynamic quote cannot link order evidence' USING ERRCODE = '23514';
    END IF;
    RETURN;
  END IF;
  IF q."consumedAt" < e."issuedAt" OR q."consumedAt" >= e."expiresAt" OR e."orderId" IS DISTINCT FROM q."orderId" THEN
    RAISE EXCEPTION 'Dynamic consumption requires atomic valid order evidence' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO o FROM "Order" WHERE id = q."orderId";
  IF NOT FOUND OR o."customerId" IS DISTINCT FROM q."customerId" OR o."subtotal" IS DISTINCT FROM q."subtotal" OR
      o."shipping" IS DISTINCT FROM q."amount" OR o."discount" IS DISTINCT FROM q."promotionDiscount" OR
      o."grandTotal"::NUMERIC <> q."subtotal"::NUMERIC - q."promotionDiscount"::NUMERIC + q."amount"::NUMERIC OR
      o."shippingMethod" IS DISTINCT FROM q."methodCode" OR o."shippingMethodTitle" IS DISTINCT FROM q."methodTitle" OR
      o."shippingPolicyRevision" IS DISTINCT FROM q."policyRevision" OR o."pricePolicyRevision" IS DISTINCT FROM q."pricePolicyRevision" THEN
    RAISE EXCEPTION 'Order financial snapshot differs from dynamic quote' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE FUNCTION shipping_quote_deferred_evidence_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."mode" = 'DYNAMIC' THEN PERFORM assert_shipping_quote_evidence(OLD.id); END IF;
  ELSIF NEW."mode" = 'DYNAMIC' THEN
    PERFORM assert_shipping_quote_evidence(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "ShippingQuote_deferred_evidence"
AFTER INSERT OR UPDATE OR DELETE ON "ShippingQuote"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shipping_quote_deferred_evidence_check();

CREATE FUNCTION shipping_evidence_deferred_quote_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."quoteId" IS NOT NULL THEN PERFORM assert_shipping_quote_evidence(OLD."quoteId"); END IF;
  ELSE
    -- The orphan exists transiently during FK SET NULL, but normal cleanup
    -- runs before this constraint trigger. At commit no detached unconsumed
    -- evidence may survive, even when constraints are IMMEDIATE.
    IF EXISTS (SELECT 1 FROM "ShippingQuoteEvidence" WHERE id = NEW.id AND "quoteId" IS NULL AND "orderId" IS NULL) THEN
      RAISE EXCEPTION 'Orphaned shipping quote evidence' USING ERRCODE = '23514';
    END IF;
    IF NEW."quoteId" IS NOT NULL THEN PERFORM assert_shipping_quote_evidence(NEW."quoteId"); END IF;
    IF TG_OP = 'UPDATE' AND OLD."quoteId" IS DISTINCT FROM NEW."quoteId" AND OLD."quoteId" IS NOT NULL THEN
      PERFORM assert_shipping_quote_evidence(OLD."quoteId");
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "ShippingQuoteEvidence_deferred_quote"
AFTER INSERT OR UPDATE OR DELETE ON "ShippingQuoteEvidence"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shipping_evidence_deferred_quote_check();

COMMIT;
