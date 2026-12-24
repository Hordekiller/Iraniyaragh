-- Additive, empty catalog of reusable measured packaging definitions.
-- No defaults, seeds or checkout wiring. A new revision replaces the logical
-- current record; previous and retired approvals remain immutable evidence.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "ShippingPackageRevisionStatus" AS ENUM ('DRAFT', 'APPROVED', 'RETIRED');

-- PostgreSQL arrays can be empty, noncanonical or contain duplicate/NULL
-- entries. Reject these before they can become a persisted eligibility policy.
CREATE FUNCTION shipping_package_classes_valid(classes "ShippingClass"[]) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT cardinality(classes) > 0
    AND array_ndims(classes) = 1
    AND array_lower(classes, 1) = 1
    AND cardinality(classes) = (SELECT count(DISTINCT value) FROM unnest(classes) AS value);
$$;

CREATE TABLE "ShippingPackageRevision" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "ShippingPackageRevisionStatus" NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "emptyWeightGrams" INTEGER NOT NULL,
  "innerLengthMm" INTEGER NOT NULL,
  "innerWidthMm" INTEGER NOT NULL,
  "innerHeightMm" INTEGER NOT NULL,
  "outerLengthMm" INTEGER NOT NULL,
  "outerWidthMm" INTEGER NOT NULL,
  "outerHeightMm" INTEGER NOT NULL,
  "maxGrossWeightGrams" INTEGER NOT NULL,
  "allowedClasses" "ShippingClass"[],
  "protectsFragile" BOOLEAN NOT NULL,
  "costRial" BIGINT,
  "measuredAt" TIMESTAMP(3) NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingPackageRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingPackageRevision_code_format" CHECK ("code" ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  CONSTRAINT "ShippingPackageRevision_positive_revision" CHECK ("revision" > 0),
  CONSTRAINT "ShippingPackageRevision_weight_capacity" CHECK (
    "emptyWeightGrams" > 0 AND "maxGrossWeightGrams" > "emptyWeightGrams"
  ),
  CONSTRAINT "ShippingPackageRevision_dimensions" CHECK (
    "innerLengthMm" > 0 AND "innerWidthMm" > 0 AND "innerHeightMm" > 0
    AND "outerLengthMm" >= "innerLengthMm"
    AND "outerWidthMm" >= "innerWidthMm"
    AND "outerHeightMm" >= "innerHeightMm"
  ),
  -- Prisma scalar-list DDL is nullable; enforce non-null through this CHECK
  -- to retain schema parity while preventing unknown eligibility.
  CONSTRAINT "ShippingPackageRevision_classes" CHECK (
    "allowedClasses" IS NOT NULL AND shipping_package_classes_valid("allowedClasses")
  ),
  CONSTRAINT "ShippingPackageRevision_fragile" CHECK (
    NOT ('FRAGILE'::"ShippingClass" = ANY("allowedClasses")) OR "protectsFragile"
  ),
  CONSTRAINT "ShippingPackageRevision_cost" CHECK ("costRial" IS NULL OR "costRial" >= 0),
  CONSTRAINT "ShippingPackageRevision_evidence" CHECK (
    "title" ~ '[^[:space:]]' AND "reason" ~ '[^[:space:]]'
    AND "requestId" ~ '[^[:space:]]' AND "measuredAt" <= "createdAt"
  )
);

CREATE UNIQUE INDEX "ShippingPackageRevision_code_revision_key" ON "ShippingPackageRevision"("code", "revision");
CREATE INDEX "ShippingPackageRevision_actorId_createdAt_idx" ON "ShippingPackageRevision"("actorId", "createdAt");
ALTER TABLE "ShippingPackageRevision" ADD CONSTRAINT "ShippingPackageRevision_actorId_fkey"
  FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION shipping_package_revision_immutable() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Shipping package revisions are immutable; append a new revision' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER shipping_package_revision_immutable_trigger
  BEFORE UPDATE OR DELETE ON "ShippingPackageRevision"
  FOR EACH ROW EXECUTE FUNCTION shipping_package_revision_immutable();

COMMIT;
