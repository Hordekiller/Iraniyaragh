BEGIN;

-- Legacy coupons remain unconstrained by the welcome-specific revision.
ALTER TABLE "Coupon" ADD COLUMN "welcomePromotionVersion" INTEGER;

ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_welcome_revision_check" CHECK (
  "welcomePromotionVersion" IS NULL OR (
    "welcomePromotionVersion" > 0 AND "customerId" IS NOT NULL
    AND "maxRedemptions" IS NOT NULL AND "maxRedemptions" = 1
    AND "code" ~ '^NW[0-9A-F]{38}$'
  )
);

-- Independent of deterministic code formatting, exactly one welcome grant per
-- customer. Legacy coupons (NULL revision) remain outside this index.
CREATE UNIQUE INDEX "Coupon_welcome_customer_unique" ON "Coupon"("customerId")
  WHERE "welcomePromotionVersion" IS NOT NULL;

CREATE FUNCTION coupon_preserve_welcome_binding() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."welcomePromotionVersion" IS DISTINCT FROM OLD."welcomePromotionVersion"
    OR (OLD."welcomePromotionVersion" IS NOT NULL AND (
      NEW."promotionId" IS DISTINCT FROM OLD."promotionId" OR
      NEW."customerId" IS DISTINCT FROM OLD."customerId" OR
      NEW."code" IS DISTINCT FROM OLD."code" OR
      NEW."maxRedemptions" IS DISTINCT FROM OLD."maxRedemptions"
    )) THEN
    RAISE EXCEPTION 'Welcome coupon issuance binding is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Coupon_preserve_welcome_binding"
  BEFORE UPDATE OF "welcomePromotionVersion", "promotionId", "customerId", "code", "maxRedemptions"
  ON "Coupon" FOR EACH ROW EXECUTE FUNCTION coupon_preserve_welcome_binding();

COMMIT;
