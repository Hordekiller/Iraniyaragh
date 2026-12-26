-- Inactive normalized manual tariff evidence. No tariff, carrier, geography or
-- package data is seeded; existing fixed ShippingMethod prices are untouched.
-- Child rows precede the header in one transaction. Deferred root FKs prevent
-- orphan commits, and insert guards plus header validation seal the revision.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TYPE "ShippingTariffRevisionStatus" AS ENUM ('DRAFT', 'APPROVED', 'RETIRED');
CREATE TYPE "ShippingTariffFormula" AS ENUM ('TIER_TOTAL', 'BASE_PLUS_TIER');
CREATE TYPE "ShippingTariffChargeTreatment" AS ENUM ('CARRIER_INCLUDED', 'SEPARATE');
CREATE TYPE "ShippingTariffRatingBasis" AS ENUM ('ACTUAL_ONLY', 'MAX_ACTUAL_VOLUMETRIC');
CREATE TYPE "ShippingTariffBillingRounding" AS ENUM ('CEIL_TO_INCREMENT');

CREATE TABLE "ShippingTariffRevision" (
  "id" TEXT NOT NULL,
  "shippingMethodId" TEXT NOT NULL,
  "shippingMethodPolicyRevision" VARCHAR(100) NOT NULL,
  "packageRevisionId" TEXT NOT NULL,
  "packageCode" VARCHAR(64) NOT NULL,
  "geographyVersion" INTEGER NOT NULL,
  "geographySnapshotSha256" CHAR(64) NOT NULL,
  "originProvinceId" VARCHAR(40) NOT NULL,
  "originCityId" VARCHAR(40) NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "ShippingTariffRevisionStatus" NOT NULL,
  "sourceReference" VARCHAR(160) NOT NULL,
  "approvalReference" VARCHAR(160),
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "allowedClasses" "ShippingClass"[],
  "maxOuterLengthMm" INTEGER NOT NULL,
  "maxOuterWidthMm" INTEGER NOT NULL,
  "maxOuterHeightMm" INTEGER NOT NULL,
  "maxGrossWeightGrams" BIGINT NOT NULL,
  "minChargeableWeightGrams" BIGINT NOT NULL,
  "maxChargeableWeightGrams" BIGINT NOT NULL,
  "maxQuoteAmountRial" BIGINT NOT NULL,
  "ratingBasis" "ShippingTariffRatingBasis" NOT NULL,
  "volumetricDivisorCm3PerKg" INTEGER,
  "billingRounding" "ShippingTariffBillingRounding" NOT NULL,
  "billingIncrementGrams" INTEGER NOT NULL,
  "reason" VARCHAR(500) NOT NULL,
  "actorId" TEXT NOT NULL,
  "requestId" VARCHAR(100) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingTariffRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingTariffRevision_scope" CHECK (
    "revision" > 0 AND "geographyVersion" > 0 AND "geographySnapshotSha256" ~ '^[0-9a-f]{64}$'
    AND "shippingMethodPolicyRevision" ~ '^[A-Za-z0-9._:-]{1,100}$'
    AND "packageCode" ~ '^[a-z0-9][a-z0-9_-]{0,63}$'
    AND "originProvinceId" ~ '^[A-Za-z0-9_-]{1,40}$' AND "originCityId" ~ '^[A-Za-z0-9_-]{1,40}$'
  ),
  CONSTRAINT "ShippingTariffRevision_evidence" CHECK (
    "sourceReference" ~ '[^[:space:]]' AND "reason" ~ '[^[:space:]]' AND "requestId" ~ '[^[:space:]]'
    AND ("approvalReference" IS NULL OR "approvalReference" ~ '[^[:space:]]')
    AND ("status" <> 'APPROVED' OR "approvalReference" IS NOT NULL)
  ),
  CONSTRAINT "ShippingTariffRevision_validity" CHECK ("startsAt" < "endsAt"),
  CONSTRAINT "ShippingTariffRevision_limits" CHECK (
    "allowedClasses" IS NOT NULL AND shipping_package_classes_valid("allowedClasses")
    AND NOT ('RESTRICTED'::"ShippingClass" = ANY("allowedClasses"))
    AND "maxOuterLengthMm" > 0 AND "maxOuterWidthMm" > 0 AND "maxOuterHeightMm" > 0
    AND "maxGrossWeightGrams" > 0 AND "minChargeableWeightGrams" > 0
    AND "maxChargeableWeightGrams" >= "minChargeableWeightGrams" AND "maxQuoteAmountRial" > 0
  ),
  CONSTRAINT "ShippingTariffRevision_rating" CHECK (
    "billingIncrementGrams" > 0 AND (
      ("ratingBasis" = 'ACTUAL_ONLY' AND "volumetricDivisorCm3PerKg" IS NULL)
      OR ("ratingBasis" = 'MAX_ACTUAL_VOLUMETRIC' AND "volumetricDivisorCm3PerKg" IS NOT NULL AND "volumetricDivisorCm3PerKg" > 0)
    )
  )
);
CREATE UNIQUE INDEX "ShippingTariffRevision_family_revision_key" ON "ShippingTariffRevision"("shippingMethodId", "packageCode", "originProvinceId", "originCityId", "revision");
CREATE INDEX "ShippingTariffRevision_packageRevisionId_idx" ON "ShippingTariffRevision"("packageRevisionId");
CREATE INDEX "ShippingTariffRevision_geographyVersion_idx" ON "ShippingTariffRevision"("geographyVersion");
CREATE INDEX "ShippingTariffRevision_actorId_createdAt_idx" ON "ShippingTariffRevision"("actorId", "createdAt");
ALTER TABLE "ShippingTariffRevision" ADD CONSTRAINT "ShippingTariffRevision_shippingMethodId_fkey" FOREIGN KEY ("shippingMethodId") REFERENCES "ShippingMethod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingTariffRevision" ADD CONSTRAINT "ShippingTariffRevision_packageRevisionId_fkey" FOREIGN KEY ("packageRevisionId") REFERENCES "ShippingPackageRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingTariffRevision" ADD CONSTRAINT "ShippingTariffRevision_geographyVersion_fkey" FOREIGN KEY ("geographyVersion") REFERENCES "DeliveryGeographyRevision"("version") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShippingTariffRevision" ADD CONSTRAINT "ShippingTariffRevision_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ShippingTariffZone" (
  "tariffRevisionId" TEXT NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "formula" "ShippingTariffFormula" NOT NULL,
  "baseRateRial" BIGINT,
  CONSTRAINT "ShippingTariffZone_pkey" PRIMARY KEY ("tariffRevisionId", "code"),
  CONSTRAINT "ShippingTariffZone_code" CHECK ("code" ~ '^[A-Za-z0-9_-]{1,40}$'),
  CONSTRAINT "ShippingTariffZone_formula" CHECK (
    ("formula" = 'TIER_TOTAL' AND "baseRateRial" IS NULL)
    OR ("formula" = 'BASE_PLUS_TIER' AND "baseRateRial" IS NOT NULL AND "baseRateRial" >= 0)
  )
);
ALTER TABLE "ShippingTariffZone" ADD CONSTRAINT "ShippingTariffZone_tariffRevisionId_fkey" FOREIGN KEY ("tariffRevisionId") REFERENCES "ShippingTariffRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE "ShippingTariffDestination" (
  "tariffRevisionId" TEXT NOT NULL,
  "zoneCode" VARCHAR(40) NOT NULL,
  "provinceId" VARCHAR(40) NOT NULL,
  "cityId" VARCHAR(40) NOT NULL,
  CONSTRAINT "ShippingTariffDestination_pkey" PRIMARY KEY ("tariffRevisionId", "provinceId", "cityId"),
  CONSTRAINT "ShippingTariffDestination_location" CHECK ("provinceId" ~ '^[A-Za-z0-9_-]{1,40}$' AND "cityId" ~ '^[A-Za-z0-9_-]{1,40}$')
);
CREATE INDEX "ShippingTariffDestination_tariffRevisionId_zoneCode_idx" ON "ShippingTariffDestination"("tariffRevisionId", "zoneCode");
ALTER TABLE "ShippingTariffDestination" ADD CONSTRAINT "ShippingTariffDestination_tariffRevisionId_zoneCode_fkey" FOREIGN KEY ("tariffRevisionId", "zoneCode") REFERENCES "ShippingTariffZone"("tariffRevisionId", "code") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "ShippingTariffTier" (
  "tariffRevisionId" TEXT NOT NULL,
  "zoneCode" VARCHAR(40) NOT NULL,
  "upperInclusiveGrams" BIGINT NOT NULL,
  "rateRial" BIGINT NOT NULL,
  CONSTRAINT "ShippingTariffTier_pkey" PRIMARY KEY ("tariffRevisionId", "zoneCode", "upperInclusiveGrams"),
  CONSTRAINT "ShippingTariffTier_positive" CHECK ("upperInclusiveGrams" > 0 AND "rateRial" >= 0)
);
ALTER TABLE "ShippingTariffTier" ADD CONSTRAINT "ShippingTariffTier_tariffRevisionId_zoneCode_fkey" FOREIGN KEY ("tariffRevisionId", "zoneCode") REFERENCES "ShippingTariffZone"("tariffRevisionId", "code") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "ShippingTariffCharge" (
  "tariffRevisionId" TEXT NOT NULL,
  "key" VARCHAR(64) NOT NULL,
  "treatment" "ShippingTariffChargeTreatment" NOT NULL,
  "amountRial" BIGINT,
  "approvalReference" VARCHAR(160) NOT NULL,
  CONSTRAINT "ShippingTariffCharge_pkey" PRIMARY KEY ("tariffRevisionId", "key"),
  CONSTRAINT "ShippingTariffCharge_key" CHECK (("key" IN ('PACKAGING', 'INSURANCE') OR "key" ~ '^ADDITIONAL:[A-Z0-9_-]{1,48}$') AND "key" NOT IN ('ADDITIONAL:PACKAGING', 'ADDITIONAL:INSURANCE')),
  CONSTRAINT "ShippingTariffCharge_amount" CHECK (
    ("treatment" = 'CARRIER_INCLUDED' AND "amountRial" IS NULL)
    OR ("treatment" = 'SEPARATE' AND "amountRial" IS NOT NULL AND "amountRial" > 0)
  ),
  CONSTRAINT "ShippingTariffCharge_evidence" CHECK ("approvalReference" ~ '[^[:space:]]')
);
ALTER TABLE "ShippingTariffCharge" ADD CONSTRAINT "ShippingTariffCharge_tariffRevisionId_fkey" FOREIGN KEY ("tariffRevisionId") REFERENCES "ShippingTariffRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- A transaction-scoped lock shared by every child insert and the header
-- seal prevents concurrent appends to a revision while it is being closed.
CREATE FUNCTION shipping_tariff_child_open() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('shipping-tariff-revision:' || NEW."tariffRevisionId", 0));
  IF EXISTS (SELECT 1 FROM "ShippingTariffRevision" WHERE "id" = NEW."tariffRevisionId") THEN
    RAISE EXCEPTION 'Tariff revision is sealed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_tariff_zone_open BEFORE INSERT ON "ShippingTariffZone" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_child_open();
CREATE TRIGGER shipping_tariff_destination_open BEFORE INSERT ON "ShippingTariffDestination" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_child_open();
CREATE TRIGGER shipping_tariff_tier_open BEFORE INSERT ON "ShippingTariffTier" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_child_open();
CREATE TRIGGER shipping_tariff_charge_open BEFORE INSERT ON "ShippingTariffCharge" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_child_open();

CREATE FUNCTION shipping_tariff_has_location(provinces JSONB, province_id TEXT, city_id TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT count(*) = 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(provinces) = 'array' THEN provinces ELSE '[]'::jsonb END) AS province,
  LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(province->'cities') = 'array' THEN province->'cities' ELSE '[]'::jsonb END) AS city
  WHERE province->>'id' = province_id AND city->>'id' = city_id;
$$;

-- Header existence seals all immutable children. Revalidate complete evidence
-- against the exact referenced geography/packaging snapshots before sealing.
CREATE FUNCTION shipping_tariff_seal_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  geography_row "DeliveryGeographyRevision"%ROWTYPE;
  package_row "ShippingPackageRevision"%ROWTYPE;
  method_row "ShippingMethod"%ROWTYPE;
  separate_total NUMERIC;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('shipping-tariff-revision:' || NEW."id", 0));
  SELECT * INTO geography_row FROM "DeliveryGeographyRevision" WHERE "version" = NEW."geographyVersion";
  IF NOT FOUND OR NEW."geographySnapshotSha256" <> encode(sha256(convert_to(jsonb_build_array(geography_row."sourceUrl", geography_row."provinces")::text, 'UTF8')), 'hex')
    OR NOT shipping_tariff_has_location(geography_row."provinces", NEW."originProvinceId", NEW."originCityId") THEN
    RAISE EXCEPTION 'Tariff geography evidence is missing or invalid' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO package_row FROM "ShippingPackageRevision" WHERE "id" = NEW."packageRevisionId";
  IF NOT FOUND OR package_row."code" <> NEW."packageCode" OR NOT (NEW."allowedClasses" <@ package_row."allowedClasses")
    OR NEW."maxGrossWeightGrams" <= package_row."emptyWeightGrams" OR NEW."maxGrossWeightGrams" > package_row."maxGrossWeightGrams"
    OR NEW."maxOuterLengthMm" < package_row."outerLengthMm" OR NEW."maxOuterWidthMm" < package_row."outerWidthMm" OR NEW."maxOuterHeightMm" < package_row."outerHeightMm" THEN
    RAISE EXCEPTION 'Tariff package evidence and limits are inconsistent' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO method_row FROM "ShippingMethod" WHERE "id" = NEW."shippingMethodId";
  IF NOT FOUND THEN RAISE EXCEPTION 'Tariff shipping method evidence is missing' USING ERRCODE = '23514'; END IF;
  IF NEW."status" = 'APPROVED' AND (
    method_row."policyRevision" <> NEW."shippingMethodPolicyRevision"
    OR package_row."status" <> 'APPROVED' OR package_row."costRial" IS NULL
    OR EXISTS (SELECT 1 FROM "ShippingPackageRevision" p WHERE p."code" = NEW."packageCode" AND p."revision" > package_row."revision")
    OR EXISTS (SELECT 1 FROM "DeliveryGeographyRevision" g WHERE g."version" > NEW."geographyVersion")
  ) THEN RAISE EXCEPTION 'Tariff cannot approve stale or incomplete evidence' USING ERRCODE = '23514'; END IF;
  IF (SELECT count(*) FROM "ShippingTariffZone" z WHERE z."tariffRevisionId" = NEW."id") NOT BETWEEN 1 AND 64
    OR (SELECT count(*) FROM "ShippingTariffDestination" d WHERE d."tariffRevisionId" = NEW."id") NOT BETWEEN 1 AND 5000
    OR EXISTS (
      WITH geography_locations AS MATERIALIZED (
        SELECT province->>'id' AS province_id, city->>'id' AS city_id, count(*) AS occurrences
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(geography_row."provinces") = 'array' THEN geography_row."provinces" ELSE '[]'::jsonb END) AS province,
        LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(province->'cities') = 'array' THEN province->'cities' ELSE '[]'::jsonb END) AS city
        GROUP BY 1, 2
      ) SELECT 1 FROM "ShippingTariffDestination" d LEFT JOIN geography_locations g
        ON g.province_id = d."provinceId" AND g.city_id = d."cityId"
      WHERE d."tariffRevisionId" = NEW."id" AND g.occurrences IS DISTINCT FROM 1::bigint
    )
    OR (SELECT count(*) FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId" = NEW."id" AND c."treatment" = 'CARRIER_INCLUDED') > 32
    OR (SELECT count(*) FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId" = NEW."id" AND c."treatment" = 'SEPARATE') > 32 THEN
    RAISE EXCEPTION 'Tariff has missing, invalid or excessive routes/fees' USING ERRCODE = '23514';
  END IF;
  SELECT COALESCE(sum(c."amountRial"), 0) INTO separate_total FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId" = NEW."id" AND c."treatment" = 'SEPARATE';
  IF separate_total > NEW."maxQuoteAmountRial" THEN RAISE EXCEPTION 'Separate fees exceed the tariff money cap' USING ERRCODE = '23514'; END IF;
  IF EXISTS (
    SELECT 1 FROM "ShippingTariffZone" z WHERE z."tariffRevisionId" = NEW."id" AND (
      NOT EXISTS (SELECT 1 FROM "ShippingTariffDestination" d WHERE d."tariffRevisionId" = z."tariffRevisionId" AND d."zoneCode" = z."code")
      OR (SELECT count(*) FROM "ShippingTariffTier" t WHERE t."tariffRevisionId" = z."tariffRevisionId" AND t."zoneCode" = z."code") NOT BETWEEN 1 AND 100
      OR (SELECT max(t."upperInclusiveGrams") FROM "ShippingTariffTier" t WHERE t."tariffRevisionId" = z."tariffRevisionId" AND t."zoneCode" = z."code") IS DISTINCT FROM NEW."maxChargeableWeightGrams"
      OR EXISTS (SELECT 1 FROM "ShippingTariffTier" t WHERE t."tariffRevisionId" = z."tariffRevisionId" AND t."zoneCode" = z."code" AND (
        t."upperInclusiveGrams" < NEW."minChargeableWeightGrams" OR t."upperInclusiveGrams" > NEW."maxChargeableWeightGrams"
        OR COALESCE(z."baseRateRial", 0)::numeric + t."rateRial" <= 0
        OR COALESCE(z."baseRateRial", 0)::numeric + t."rateRial" + separate_total > NEW."maxQuoteAmountRial"
      ))
    )
  ) THEN RAISE EXCEPTION 'Every tariff zone requires full positive bounded weight tiers and covered destinations' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_tariff_revision_seal BEFORE INSERT ON "ShippingTariffRevision" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_seal_revision();

CREATE FUNCTION shipping_tariff_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Manual tariff evidence is immutable; append a new revision' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER shipping_tariff_revision_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffRevision" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();
CREATE TRIGGER shipping_tariff_zone_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffZone" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();
CREATE TRIGGER shipping_tariff_destination_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffDestination" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();
CREATE TRIGGER shipping_tariff_tier_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffTier" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();
CREATE TRIGGER shipping_tariff_charge_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffCharge" FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();
COMMIT;
