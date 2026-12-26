-- CreateEnum
CREATE TYPE "LoyaltyReservationState" AS ENUM ('RESERVED', 'CONSUMED', 'RELEASED');

-- CreateEnum
CREATE TYPE "LoyaltyReservationReleaseReason" AS ENUM ('CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "LoyaltyRedemptionPolicySnapshot" (
    "revision" VARCHAR(64) NOT NULL,
    "termsDigest" CHAR(64) NOT NULL,
    "irrPerPoint" BIGINT NOT NULL,
    "minimumPoints" BIGINT NOT NULL,
    "maximumDiscountIrr" BIGINT NOT NULL,
    "maximumDiscountBps" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyRedemptionPolicySnapshot_pkey" PRIMARY KEY ("revision")
);

-- CreateTable
CREATE TABLE "LoyaltyRedemptionReservation" (
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "checkoutFingerprint" CHAR(64) NOT NULL,
    "policyRevision" VARCHAR(64) NOT NULL,
    "termsDigest" CHAR(64) NOT NULL,
    "irrPerPoint" BIGINT NOT NULL,
    "points" BIGINT NOT NULL,
    "eligibleGoodsIrr" BIGINT NOT NULL,
    "payableBeforeLoyaltyIrr" BIGINT NOT NULL,
    "discountIrr" BIGINT NOT NULL,
    "paymentIrr" BIGINT NOT NULL,
    "state" "LoyaltyReservationState" NOT NULL DEFAULT 'RESERVED',
    "paymentId" TEXT,
    "releaseReason" "LoyaltyReservationReleaseReason",
    "terminalAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyRedemptionReservation_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRedemptionPolicySnapshot_termsDigest_key" ON "LoyaltyRedemptionPolicySnapshot"("termsDigest");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRedemptionPolicySnapshot_revision_termsDigest_key" ON "LoyaltyRedemptionPolicySnapshot"("revision", "termsDigest");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRedemptionReservation_paymentId_key" ON "LoyaltyRedemptionReservation"("paymentId");

-- CreateIndex
CREATE INDEX "LoyaltyRedemptionReservation_customerId_state_idx" ON "LoyaltyRedemptionReservation"("customerId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyRedemptionReservation_orderId_customerId_key" ON "LoyaltyRedemptionReservation"("orderId", "customerId");

-- AddForeignKey
ALTER TABLE "LoyaltyRedemptionReservation" ADD CONSTRAINT "LoyaltyRedemptionReservation_orderId_customerId_fkey" FOREIGN KEY ("orderId", "customerId") REFERENCES "Order"("id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LoyaltyRedemptionReservation" ADD CONSTRAINT "LoyaltyRedemptionReservation_policyRevision_termsDigest_fkey" FOREIGN KEY ("policyRevision", "termsDigest") REFERENCES "LoyaltyRedemptionPolicySnapshot"("revision", "termsDigest") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "LoyaltyRedemptionReservation" ADD CONSTRAINT "LoyaltyRedemptionReservation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Canonical policy terms must match their exact SHA-256 approval digest. The
-- approved environment digest is a commissioning guard, not an owner signature.
ALTER TABLE "LoyaltyRedemptionPolicySnapshot"
  ADD CONSTRAINT "LoyaltyRedemptionPolicySnapshot_valid_terms" CHECK (
    "revision" ~ '^[A-Za-z0-9_-]{1,64}$' AND
    "irrPerPoint" > 0 AND "minimumPoints" > 0 AND "maximumDiscountIrr" > 0 AND
    "maximumDiscountBps" BETWEEN 1 AND 10000 AND
    "irrPerPoint"::numeric * "minimumPoints"::numeric <= "maximumDiscountIrr" AND
    "termsDigest" = encode(sha256(convert_to(format(
      '["loyalty-redemption-v1","%s","%s","%s","%s","%s"]',
      "revision", "irrPerPoint", "minimumPoints", "maximumDiscountIrr", "maximumDiscountBps"
    ), 'UTF8')), 'hex')
  );

ALTER TABLE "LoyaltyRedemptionReservation"
  ADD CONSTRAINT "LoyaltyRedemptionReservation_valid_amounts" CHECK (
    "checkoutFingerprint" ~ '^[0-9a-f]{64}$' AND
    "irrPerPoint" > 0 AND "points" > 0 AND "eligibleGoodsIrr" > 0 AND
    "payableBeforeLoyaltyIrr" >= "eligibleGoodsIrr" AND "discountIrr" > 0 AND
    "discountIrr"::numeric = "points"::numeric * "irrPerPoint"::numeric AND
    "discountIrr" <= "eligibleGoodsIrr" AND "paymentIrr" > 0 AND
    "paymentIrr"::numeric + "discountIrr"::numeric = "payableBeforeLoyaltyIrr"::numeric
  ),
  ADD CONSTRAINT "LoyaltyRedemptionReservation_valid_state" CHECK (
    ("state" = 'RESERVED' AND "paymentId" IS NULL AND "releaseReason" IS NULL AND "terminalAt" IS NULL) OR
    ("state" = 'CONSUMED' AND "paymentId" IS NOT NULL AND "releaseReason" IS NULL AND "terminalAt" IS NOT NULL) OR
    ("state" = 'RELEASED' AND "paymentId" IS NULL AND "releaseReason" IS NOT NULL AND "terminalAt" IS NOT NULL)
  );

CREATE FUNCTION "loyalty_redemption_policy_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Loyalty policy snapshots are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "LoyaltyRedemptionPolicySnapshot_immutable"
BEFORE UPDATE OR DELETE ON "LoyaltyRedemptionPolicySnapshot"
FOR EACH ROW EXECUTE FUNCTION "loyalty_redemption_policy_immutable"();

-- A consumed hold is itself a permanent debit record. Available balance is
-- historical awards less RESERVED/CONSUMED holds. Actual refund restoration
-- and expiry require separately approved later movement/lot models.
CREATE FUNCTION "loyalty_redemption_reservation_guard"() RETURNS trigger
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
    SELECT p.* INTO policy_row FROM "LoyaltyRedemptionPolicySnapshot" p
      WHERE p.revision = NEW."policyRevision" AND p."termsDigest" = NEW."termsDigest";
    IF NOT FOUND OR policy_row."irrPerPoint" <> NEW."irrPerPoint" OR
      NEW.points < policy_row."minimumPoints" OR NEW."discountIrr" > policy_row."maximumDiscountIrr" OR
      NEW."discountIrr"::numeric * 10000 > NEW."eligibleGoodsIrr"::numeric * policy_row."maximumDiscountBps" THEN
      RAISE EXCEPTION 'Loyalty hold exceeds approved terms' USING ERRCODE = '23514';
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
  IF OLD.state <> 'RESERVED' OR NEW.state NOT IN ('CONSUMED','RELEASED') OR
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
CREATE TRIGGER "LoyaltyRedemptionReservation_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "LoyaltyRedemptionReservation"
FOR EACH ROW EXECUTE FUNCTION "loyalty_redemption_reservation_guard"();

