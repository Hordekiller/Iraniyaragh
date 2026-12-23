-- Add tracked independent transitions; existing approval rows are retained as
-- untracked historical evidence. Never weaken draft command constraints.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE "ShippingTariffReviewCommand" (
  "id" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "keyHash" CHAR(64) NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "sourceRevisionId" TEXT NOT NULL,
  "draftRevisionId" TEXT NOT NULL,
  "resultRevisionId" TEXT NOT NULL,
  "decision" "ShippingTariffRevisionStatus" NOT NULL,
  "reviewEvidenceSha256" CHAR(64) NOT NULL,
  "commercialPolicyRevision" VARCHAR(100) NOT NULL,
  "authorityReference" VARCHAR(160) NOT NULL,
  "authorityExpiresAt" TIMESTAMP(3) NOT NULL,
  "maxQuoteAmountRial" BIGINT NOT NULL,
  "maxGrossWeightGrams" BIGINT NOT NULL,
  "maxChargeableWeightGrams" BIGINT NOT NULL,
  "maxOuterDimensionMm" INTEGER NOT NULL,
  "maxValidityDays" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShippingTariffReviewCommand_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShippingTariffReviewCommand_fields" CHECK (
    "decision" IN ('APPROVED','RETIRED') AND
    "keyHash" ~ '^[0-9a-f]{64}$' AND "payloadHash" ~ '^[0-9a-f]{64}$'
    AND "reviewEvidenceSha256" ~ '^[0-9a-f]{64}$'
    AND "commercialPolicyRevision" ~ '^[A-Za-z0-9._:-]{1,100}$'
    AND "authorityReference" ~ '[^[:space:]]' AND "authorityExpiresAt" > "createdAt"
    AND "maxQuoteAmountRial">0 AND "maxGrossWeightGrams">0 AND "maxChargeableWeightGrams">0
    AND "maxOuterDimensionMm">0 AND "maxValidityDays" BETWEEN 1 AND 366
  ),
  CONSTRAINT "ShippingTariffReviewCommand_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingTariffReviewCommand_sourceRevisionId_fkey" FOREIGN KEY ("sourceRevisionId") REFERENCES "ShippingTariffRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingTariffReviewCommand_draftRevisionId_fkey" FOREIGN KEY ("draftRevisionId") REFERENCES "ShippingTariffRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ShippingTariffReviewCommand_resultRevisionId_fkey" FOREIGN KEY ("resultRevisionId") REFERENCES "ShippingTariffRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ShippingTariffReviewCommand_actorId_keyHash_key" ON "ShippingTariffReviewCommand"("actorId","keyHash");
CREATE UNIQUE INDEX "ShippingTariffReviewCommand_sourceRevisionId_key" ON "ShippingTariffReviewCommand"("sourceRevisionId");
CREATE UNIQUE INDEX "ShippingTariffReviewCommand_resultRevisionId_key" ON "ShippingTariffReviewCommand"("resultRevisionId");
CREATE INDEX "ShippingTariffReviewCommand_draftRevisionId_idx" ON "ShippingTariffReviewCommand"("draftRevisionId");

-- Compare byte-preserving, canonical PostgreSQL JSONB values of all monetary
-- and commercial payload fields, including every immutable child. No rate,
-- destination, fee or package reference can be silently changed by approval.
CREATE FUNCTION shipping_tariff_review_payload(revision_id TEXT) RETURNS JSONB
LANGUAGE sql STABLE STRICT AS $$
 SELECT jsonb_build_array(
   to_jsonb(r) - ARRAY['id','revision','status','approvalReference','reason','actorId','requestId','createdAt','commandKeyHash','commandFingerprint']::text[],
   (SELECT COALESCE(jsonb_agg(to_jsonb(z)-'tariffRevisionId' ORDER BY z."code" COLLATE "C"),'[]'::jsonb) FROM "ShippingTariffZone" z WHERE z."tariffRevisionId"=r."id"),
   (SELECT COALESCE(jsonb_agg(to_jsonb(d)-'tariffRevisionId' ORDER BY d."provinceId" COLLATE "C",d."cityId" COLLATE "C"),'[]'::jsonb) FROM "ShippingTariffDestination" d WHERE d."tariffRevisionId"=r."id"),
   (SELECT COALESCE(jsonb_agg(to_jsonb(t)-'tariffRevisionId' ORDER BY t."zoneCode" COLLATE "C",t."upperInclusiveGrams"),'[]'::jsonb) FROM "ShippingTariffTier" t WHERE t."tariffRevisionId"=r."id"),
   (SELECT COALESCE(jsonb_agg(to_jsonb(c)-'tariffRevisionId' ORDER BY c."key" COLLATE "C"),'[]'::jsonb) FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId"=r."id")
 ) FROM "ShippingTariffRevision" r WHERE r."id"=revision_id;
$$;

-- Exact document-binding hash includes immutable source (including draft
-- actor/command), commercial payload and current method/package/geography.
-- This is a fingerprint, never provider authentication or authority proof.
CREATE FUNCTION shipping_tariff_review_evidence_hash(revision_id TEXT) RETURNS TEXT
LANGUAGE sql STABLE STRICT AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('SHIPPING_TARIFF_REVIEW_V1',to_jsonb(r),
   shipping_tariff_review_payload(r."id"),
   (SELECT jsonb_build_array(m."id",m."code",m."version",m."policyRevision",m."isActive") FROM "ShippingMethod" m WHERE m."id"=r."shippingMethodId"),
   (SELECT jsonb_build_array(to_jsonb(p), (SELECT to_jsonb(c) FROM "ShippingPackageCommand" c WHERE c."revisionId"=p."id"))
      FROM "ShippingPackageRevision" p WHERE p."code"=r."packageCode" ORDER BY p."revision" DESC LIMIT 1),
   (SELECT jsonb_build_array(g."version",encode(sha256(convert_to(jsonb_build_array(g."sourceUrl",g."provinces")::text,'UTF8')),'hex'))
      FROM "DeliveryGeographyRevision" g ORDER BY g."version" DESC LIMIT 1))::text,'UTF8')),'hex')
 FROM "ShippingTariffRevision" r WHERE r."id"=revision_id;
$$;

CREATE FUNCTION shipping_tariff_review_command_validate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE source "ShippingTariffRevision"%ROWTYPE; result "ShippingTariffRevision"%ROWTYPE;
 draft "ShippingTariffRevision"%ROWTYPE; previous "ShippingTariffReviewCommand"%ROWTYPE;
 method "ShippingMethod"%ROWTYPE; pkg "ShippingPackageRevision"%ROWTYPE; pkg_cmd "ShippingPackageCommand"%ROWTYPE;
BEGIN
 -- Server timestamp in UTC, independent of session timezone.
 NEW."createdAt":=timezone('UTC',CURRENT_TIMESTAMP);
 SELECT * INTO source FROM "ShippingTariffRevision" WHERE "id"=NEW."sourceRevisionId";
 IF NOT FOUND THEN RAISE EXCEPTION 'Review source not found' USING ERRCODE='23514'; END IF;
 SELECT * INTO result FROM "ShippingTariffRevision" WHERE "id"=NEW."resultRevisionId";
 IF NOT FOUND OR NEW."authorityExpiresAt"<=timezone('UTC',CURRENT_TIMESTAMP)
  OR result."actorId" IS DISTINCT FROM NEW."actorId" OR result."status" IS DISTINCT FROM NEW."decision"
  OR result."approvalReference" IS DISTINCT FROM NEW."authorityReference" OR result."revision"::bigint<>source."revision"::bigint+1
  OR shipping_tariff_review_payload(source."id") IS DISTINCT FROM shipping_tariff_review_payload(result."id")
  OR EXISTS(SELECT 1 FROM "ShippingTariffRevision" x WHERE x."shippingMethodId"=source."shippingMethodId" AND x."packageCode"=source."packageCode"
    AND x."originProvinceId"=source."originProvinceId" AND x."originCityId"=source."originCityId" AND x."revision">source."revision" AND x."id"<>result."id")
  OR NEW."reviewEvidenceSha256" IS DISTINCT FROM shipping_tariff_review_evidence_hash(source."id") THEN
   IF shipping_tariff_review_payload(source."id") IS DISTINCT FROM shipping_tariff_review_payload(result."id") THEN
     RAISE EXCEPTION 'Tariff commercial payload changed during review' USING ERRCODE='23514';
   ELSIF NEW."reviewEvidenceSha256" IS DISTINCT FROM shipping_tariff_review_evidence_hash(source."id") THEN
     RAISE EXCEPTION 'Current tariff review evidence changed' USING ERRCODE='23514';
   ELSE
     RAISE EXCEPTION 'Review must append the exact current sealed tariff with valid authority' USING ERRCODE='23514';
   END IF;
 END IF;
 SELECT * INTO draft FROM "ShippingTariffRevision" WHERE "id"=NEW."draftRevisionId";
 IF NOT FOUND OR draft."status"<>'DRAFT' OR draft."approvalReference" IS NOT NULL OR draft."commandKeyHash" IS NULL
   OR draft."commandFingerprint" IS NULL OR draft."actorId"=NEW."actorId" THEN
   RAISE EXCEPTION 'Review requires a tracked original draft and independent actor' USING ERRCODE='23514';
 END IF;

 IF NEW."decision"='APPROVED' THEN
   IF source."id"<>draft."id" OR source."status"<>'DRAFT' OR source."endsAt"<=timezone('UTC',CURRENT_TIMESTAMP)
     OR source."maxQuoteAmountRial">NEW."maxQuoteAmountRial" OR source."maxGrossWeightGrams">NEW."maxGrossWeightGrams"
     OR source."maxChargeableWeightGrams">NEW."maxChargeableWeightGrams"
     OR greatest(source."maxOuterLengthMm",source."maxOuterWidthMm",source."maxOuterHeightMm")>NEW."maxOuterDimensionMm"
     OR source."endsAt"-source."startsAt">NEW."maxValidityDays"*INTERVAL '1 day' THEN
     RAISE EXCEPTION 'Only a current unexpired tracked draft can be approved' USING ERRCODE='23514';
   END IF;
   SELECT * INTO method FROM "ShippingMethod" WHERE "id"=source."shippingMethodId" FOR SHARE;
   IF NOT FOUND OR NOT method."isActive" OR method."policyRevision"<>source."shippingMethodPolicyRevision" THEN
     RAISE EXCEPTION 'Approval requires current active method evidence' USING ERRCODE='23514';
   END IF;
   SELECT * INTO pkg FROM "ShippingPackageRevision" WHERE "id"=source."packageRevisionId";
   IF NOT FOUND OR pkg."status"<>'APPROVED' OR pkg."costRial" IS NULL
     OR EXISTS (SELECT 1 FROM "ShippingPackageRevision" p WHERE p."code"=pkg."code" AND p."revision">pkg."revision") THEN
     RAISE EXCEPTION 'Approval requires current measured approved package' USING ERRCODE='23514';
   END IF;
   SELECT * INTO pkg_cmd FROM "ShippingPackageCommand" WHERE "revisionId"=pkg."id";
   IF NOT FOUND OR pkg_cmd."actorId"<>pkg."actorId" OR pkg_cmd."costEvidenceReference" IS NULL THEN
     RAISE EXCEPTION 'Approval requires documented measured package cost' USING ERRCODE='23514';
   END IF;
   IF EXISTS(SELECT 1 FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId"=source."id" AND c."key"='PACKAGING'
     AND c."treatment"='SEPARATE' AND c."amountRial" IS DISTINCT FROM pkg."costRial")
     OR (pkg."costRial">0 AND NOT EXISTS(SELECT 1 FROM "ShippingTariffCharge" c WHERE c."tariffRevisionId"=source."id" AND c."key"='PACKAGING')) THEN
     RAISE EXCEPTION 'Package cost treatment must be complete without inconsistent separate charges' USING ERRCODE='23514';
   END IF;
 ELSIF source."status"='DRAFT' THEN
   IF source."id"<>draft."id" THEN RAISE EXCEPTION 'Retirement must bind its original draft' USING ERRCODE='23514'; END IF;
 ELSIF source."status"='APPROVED' THEN
   SELECT * INTO previous FROM "ShippingTariffReviewCommand" WHERE "resultRevisionId"=source."id" AND "decision"='APPROVED';
   IF NOT FOUND OR previous."draftRevisionId"<>draft."id" THEN
     RAISE EXCEPTION 'Retirement requires tracked independent source approval' USING ERRCODE='23514';
   END IF;
 ELSE
   RAISE EXCEPTION 'A retired tariff cannot be reviewed again' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER shipping_tariff_review_command_validate_insert BEFORE INSERT ON "ShippingTariffReviewCommand"
 FOR EACH ROW EXECUTE FUNCTION shipping_tariff_review_command_validate();
CREATE TRIGGER shipping_tariff_review_command_immutable BEFORE UPDATE OR DELETE ON "ShippingTariffReviewCommand"
 FOR EACH ROW EXECUTE FUNCTION shipping_tariff_immutable();

-- New approval/retirement rows may be inserted only together with their
-- tracked independent command. Existing rows are not backfilled or rewritten.
CREATE FUNCTION shipping_tariff_review_required() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."status" IN ('APPROVED','RETIRED') AND NOT EXISTS (
   SELECT 1 FROM "ShippingTariffReviewCommand" c WHERE c."resultRevisionId"=NEW."id"
   AND c."actorId"=NEW."actorId" AND c."decision"=NEW."status"
 ) THEN RAISE EXCEPTION 'New approval or retirement requires its immutable review command' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER shipping_tariff_review_required_command AFTER INSERT ON "ShippingTariffRevision"
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shipping_tariff_review_required();
COMMIT;
