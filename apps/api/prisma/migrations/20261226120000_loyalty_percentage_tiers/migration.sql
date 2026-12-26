-- Existing holds retain their fixed-rate checks. No existing financial rows change.
CREATE TABLE "LoyaltyTierRevision" (
  version INTEGER PRIMARY KEY, terms JSONB NOT NULL, digest CHAR(64) NOT NULL,
  "actorId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER "LoyaltyTierRevision_immutable" BEFORE UPDATE OR DELETE ON "LoyaltyTierRevision"
FOR EACH ROW EXECUTE FUNCTION "loyalty_redemption_policy_immutable"();

ALTER TABLE "LoyaltyRedemptionReservation"
  ADD COLUMN "tierVersion" INTEGER REFERENCES "LoyaltyTierRevision"(version) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD COLUMN "tierPercent" INTEGER,
  ALTER COLUMN "irrPerPoint" DROP NOT NULL,
  ALTER COLUMN "policyRevision" DROP NOT NULL,
  DROP CONSTRAINT "LoyaltyRedemptionReservation_valid_amounts",
  ADD CONSTRAINT "LoyaltyRedemptionReservation_valid_amounts" CHECK (
    "checkoutFingerprint" ~ '^[0-9a-f]{64}$' AND
    "points" > 0 AND "eligibleGoodsIrr" > 0 AND "payableBeforeLoyaltyIrr" >= "eligibleGoodsIrr" AND
    "discountIrr" > 0 AND "discountIrr" <= "eligibleGoodsIrr" AND "paymentIrr" > 0 AND
    "paymentIrr"::numeric + "discountIrr"::numeric = "payableBeforeLoyaltyIrr"::numeric AND
    (("tierVersion" IS NULL AND "tierPercent" IS NULL AND "policyRevision" IS NOT NULL AND
      "irrPerPoint" IS NOT NULL AND "irrPerPoint" > 0 AND "discountIrr"::numeric = points::numeric * "irrPerPoint"::numeric)
    OR ("tierVersion" IS NOT NULL AND "tierPercent" IS NOT NULL AND "tierPercent" BETWEEN 1 AND 10 AND
        "policyRevision" IS NULL AND "irrPerPoint" IS NULL))
  );

CREATE OR REPLACE FUNCTION "loyalty_redemption_reservation_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  order_row record;
  policy_row record;
  balance numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Loyalty reservations cannot be deleted' USING ERRCODE = '23514';
  END IF;

  PERFORM id FROM "Customer" WHERE id = NEW."customerId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loyalty customer unavailable' USING ERRCODE = '23514';
  END IF;
  SELECT o.status, o."grandTotal", o.subtotal, o.discount INTO order_row
    FROM "Order" o
    WHERE o.id = NEW."orderId" AND o."customerId" = NEW."customerId";
  IF NOT FOUND OR order_row."grandTotal" <> NEW."paymentIrr" OR
    order_row.subtotal < NEW."eligibleGoodsIrr" OR order_row.discount < NEW."discountIrr" THEN
    RAISE EXCEPTION 'Loyalty order evidence disagrees' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "DoorOrder" d WHERE d.id = NEW."orderId") THEN
    RAISE EXCEPTION 'Loyalty redemption excludes custom door orders' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'RESERVED' OR order_row.status NOT IN ('DRAFT', 'PENDING_PAYMENT') THEN
      RAISE EXCEPTION 'Loyalty holds require an unpaid order' USING ERRCODE = '23514';
    END IF;
    IF NEW."tierVersion" IS NOT NULL THEN
      SELECT * INTO policy_row FROM "LoyaltyTierRevision" ORDER BY version DESC LIMIT 1;
      IF NOT FOUND OR current_setting('transaction_isolation') <> 'serializable' OR
        NEW."tierVersion" <> policy_row.version OR NEW."termsDigest" <> policy_row.digest OR
        policy_row.terms->>'enabled' IS DISTINCT FROM 'true' OR
        NEW."eligibleGoodsIrr" < (policy_row.terms->>'minimumIrr')::bigint OR
        NOT EXISTS (SELECT 1 FROM jsonb_array_elements(policy_row.terms->'tiers') t
          WHERE (t->>'percent')::integer = NEW."tierPercent" AND (t->>'points')::bigint = NEW.points) OR
        NEW."discountIrr" <> LEAST((policy_row.terms->>'capIrr')::numeric,
            floor(NEW."eligibleGoodsIrr"::numeric * NEW."tierPercent" / 100)) THEN
        RAISE EXCEPTION 'Unapproved percentage redemption' USING ERRCODE = '23514';
      END IF;
    ELSE
      SELECT p.* INTO policy_row FROM "LoyaltyRedemptionPolicySnapshot" p
        WHERE p.revision = NEW."policyRevision" AND p."termsDigest" = NEW."termsDigest";
      IF NOT FOUND OR policy_row."irrPerPoint" <> NEW."irrPerPoint" OR
        NEW.points < policy_row."minimumPoints" OR NEW."discountIrr" > policy_row."maximumDiscountIrr" OR
        NEW."discountIrr"::numeric * 10000 > NEW."eligibleGoodsIrr"::numeric * policy_row."maximumDiscountBps" THEN
        RAISE EXCEPTION 'Loyalty hold exceeds approved terms' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF EXISTS (
      SELECT 1 FROM "OutboxEvent" e
      JOIN "Payment" p ON p.id = e."aggregateId" AND e."aggregateType" = 'payment'
      JOIN "Order" o ON o.id = p."orderId"
      LEFT JOIN "LoyaltyReferral" r ON r."customerId" = o."customerId"
      WHERE e.topic IN ('PAYMENT_VERIFIED','PAYMENT_REFUNDED') AND e."consumedAt" IS NULL
        AND p."gatewayEnvironment" = 'live'
        AND (o."customerId" = NEW."customerId" OR r."inviterId" = NEW."customerId")
    ) THEN
      RAISE EXCEPTION 'Loyalty ledger reconciliation is pending' USING ERRCODE = '23514';
    END IF;
    SELECT
      COALESCE((SELECT SUM(l.points) FROM "LoyaltyEntry" l WHERE l."customerId" = NEW."customerId"), 0)
      - COALESCE((SELECT SUM(h.points) FROM "LoyaltyRedemptionReservation" h
          WHERE h."customerId" = NEW."customerId" AND h.state IN ('RESERVED','CONSUMED')), 0)
      INTO balance;
    IF balance < NEW.points OR balance > 9223372036854775807 THEN
      RAISE EXCEPTION 'Loyalty available balance is insufficient' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  -- Only a one-way transition is writable. Create/financial/identity fields
  -- remain immutable even for an UPDATE that bypasses the application.
  IF (NEW."tierVersion", NEW."tierPercent") IS DISTINCT FROM (OLD."tierVersion", OLD."tierPercent") OR OLD.state <> 'RESERVED' OR NEW.state NOT IN ('CONSUMED','RELEASED') OR
    ROW(NEW."orderId", NEW."customerId", NEW."checkoutFingerprint", NEW."policyRevision", NEW."termsDigest",
        NEW."irrPerPoint", NEW.points, NEW."eligibleGoodsIrr", NEW."payableBeforeLoyaltyIrr", NEW."discountIrr",
        NEW."paymentIrr", NEW."createdAt") IS DISTINCT FROM
    ROW(OLD."orderId", OLD."customerId", OLD."checkoutFingerprint", OLD."policyRevision", OLD."termsDigest",
        OLD."irrPerPoint", OLD.points, OLD."eligibleGoodsIrr", OLD."payableBeforeLoyaltyIrr", OLD."discountIrr",
        OLD."paymentIrr", OLD."createdAt") THEN
    RAISE EXCEPTION 'Loyalty reservation is immutable except for settlement' USING ERRCODE = '23514';
  END IF;
  IF NEW.state = 'CONSUMED' THEN
    IF order_row.status <> 'PAID' OR NOT EXISTS (
      SELECT 1 FROM "Payment" p JOIN "OutboxEvent" e
        ON e."deduplicationKey" = 'payment-verified:' || p.id
        AND e."aggregateType" = 'payment' AND e."aggregateId" = p.id AND e.topic = 'PAYMENT_VERIFIED'
      WHERE p.id = NEW."paymentId" AND p."orderId" = NEW."orderId" AND p.amount = NEW."paymentIrr"
        AND p.status = 'PAID' AND p."gatewayEnvironment" = 'live'
        AND COALESCE(p."referenceId", '') <> '' AND COALESCE(p.authority, '') <> ''
    ) THEN
      RAISE EXCEPTION 'Loyalty consumption requires verified payment evidence' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF order_row.status <> 'CANCELLED' OR NOT EXISTS (
      SELECT 1 FROM "OrderTransition" t WHERE t."orderId" = NEW."orderId" AND t."from" = 'PENDING_PAYMENT' AND t."to" = 'CANCELLED'
        AND ((NEW."releaseReason" = 'EXPIRED' AND t.reason = 'RESERVATION_EXPIRED')
          OR (NEW."releaseReason" = 'CANCELLED' AND t.reason IN ('CUSTOMER_CANCELLED','STAFF_CANCELLED')))
    ) THEN
      RAISE EXCEPTION 'Loyalty release requires cancellation/expiry evidence' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
