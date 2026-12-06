BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "ProductReviewSource" AS ENUM ('CUSTOMER_ONLINE', 'ADMIN_ENTERED_OFFLINE', 'LEGACY_UNKNOWN');
ALTER TYPE "ProductReviewStatus" ADD VALUE 'DRAFT';

-- Unconstrained NUMERIC preserves the submitted scale long enough for the check to reject
-- overprecision. NUMERIC(2,1) would round 4.55 to 4.6 before evaluating a check.
ALTER TABLE "ProductReview"
  ALTER COLUMN "rating" TYPE NUMERIC USING "rating"::NUMERIC,
  ALTER COLUMN "customerId" DROP NOT NULL,
  ALTER COLUMN "orderId" DROP NOT NULL,
  ADD COLUMN "source" "ProductReviewSource" NOT NULL DEFAULT 'LEGACY_UNKNOWN',
  ADD COLUMN "displayName" VARCHAR(99),
  ADD COLUMN "createdById" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "offlineReference" VARCHAR(200),
  ADD COLUMN "offlineVerifiedAt" TIMESTAMP(3),
  ADD CONSTRAINT "ProductReview_rating_precision" CHECK ("rating" = trunc("rating", 1)),
  ADD CONSTRAINT "ProductReview_source_integrity" CHECK (
    CASE "source"
      WHEN 'CUSTOMER_ONLINE' THEN "customerId" IS NOT NULL AND "orderId" IS NOT NULL AND "createdById" IS NOT NULL AND "displayName" IS NULL
      WHEN 'ADMIN_ENTERED_OFFLINE' THEN "createdById" IS NOT NULL AND length(trim(coalesce("displayName", ''))) > 0 AND "orderId" IS NULL
      ELSE "displayName" IS NULL
    END AND (
      ("offlineVerifiedAt" IS NULL AND "offlineReference" IS NULL)
      OR ("source" = 'ADMIN_ENTERED_OFFLINE' AND length(trim(coalesce("offlineReference", ''))) > 0)
    )
  );
COMMIT;
