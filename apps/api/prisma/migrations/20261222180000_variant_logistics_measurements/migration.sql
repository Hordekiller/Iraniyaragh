-- Additive, nullable expansion; no table-wide data rewrite or automatic verification.
-- Existing centimeter values remain readable; a positive exact legacy value is
-- converted lazily by the private API or by a future legacy measurement write.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "ShippingClass" AS ENUM ('STANDARD', 'HEAVY', 'LONG', 'BULKY', 'FRAGILE', 'RESTRICTED', 'FREIGHT_ONLY');

ALTER TABLE "ProductVariant"
  ADD COLUMN "lengthMm" INTEGER,
  ADD COLUMN "widthMm" INTEGER,
  ADD COLUMN "heightMm" INTEGER,
  ADD COLUMN "shippingClass" "ShippingClass",
  ADD COLUMN "logisticsMeasuredAt" TIMESTAMP(3);

-- Null means unknown. Keep legacy invalid/zero measurements unverified.
ALTER TABLE "ProductVariant"
  ADD CONSTRAINT "ProductVariant_logistics_positive_dimensions" CHECK (
    ("lengthMm" IS NULL OR "lengthMm" > 0) AND
    ("widthMm" IS NULL OR "widthMm" > 0) AND
    ("heightMm" IS NULL OR "heightMm" > 0)
  ) NOT VALID,
  ADD CONSTRAINT "ProductVariant_logistics_complete_evidence" CHECK (
    "logisticsMeasuredAt" IS NULL OR (
      "weightGrams" IS NOT NULL AND "weightGrams" > 0 AND
      "lengthMm" IS NOT NULL AND "lengthMm" > 0 AND
      "widthMm" IS NOT NULL AND "widthMm" > 0 AND
      "heightMm" IS NOT NULL AND "heightMm" > 0 AND
      "shippingClass" IS NOT NULL
    )
  ) NOT VALID;

-- Preserve forward/rollback compatibility with older writers. One axis can
-- be changed by only one representation at a time; mm is the canonical
-- representation for measured rows. Do not fabricate a rounded centimeter.
CREATE FUNCTION product_variant_sync_logistics() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  legacy_changed BOOLEAN := FALSE;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."lengthMm" IS NOT NULL THEN
      IF NEW."lengthCm" IS NOT NULL THEN
        RAISE EXCEPTION 'Conflicting logistics representations: length' USING ERRCODE = '23514';
      END IF;
      NEW."lengthCm" := CASE WHEN NEW."lengthMm" % 10 = 0 THEN NEW."lengthMm" / 10 ELSE NULL END;
    ELSIF NEW."lengthCm" BETWEEN 1 AND 214748364 THEN
      NEW."lengthMm" := NEW."lengthCm" * 10;
      legacy_changed := TRUE;
    END IF;
    IF NEW."widthMm" IS NOT NULL THEN
      IF NEW."widthCm" IS NOT NULL THEN
        RAISE EXCEPTION 'Conflicting logistics representations: width' USING ERRCODE = '23514';
      END IF;
      NEW."widthCm" := CASE WHEN NEW."widthMm" % 10 = 0 THEN NEW."widthMm" / 10 ELSE NULL END;
    ELSIF NEW."widthCm" BETWEEN 1 AND 214748364 THEN
      NEW."widthMm" := NEW."widthCm" * 10;
      legacy_changed := TRUE;
    END IF;
    IF NEW."heightMm" IS NOT NULL THEN
      IF NEW."heightCm" IS NOT NULL THEN
        RAISE EXCEPTION 'Conflicting logistics representations: height' USING ERRCODE = '23514';
      END IF;
      NEW."heightCm" := CASE WHEN NEW."heightMm" % 10 = 0 THEN NEW."heightMm" / 10 ELSE NULL END;
    ELSIF NEW."heightCm" BETWEEN 1 AND 214748364 THEN
      NEW."heightMm" := NEW."heightCm" * 10;
      legacy_changed := TRUE;
    END IF;
    IF legacy_changed THEN
      NEW."logisticsMeasuredAt" := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."lengthMm" IS DISTINCT FROM OLD."lengthMm" AND NEW."lengthCm" IS DISTINCT FROM OLD."lengthCm" THEN
    RAISE EXCEPTION 'Conflicting logistics representations: length' USING ERRCODE = '23514';
  ELSIF NEW."lengthMm" IS DISTINCT FROM OLD."lengthMm" THEN
    NEW."lengthCm" := CASE WHEN NEW."lengthMm" % 10 = 0 THEN NEW."lengthMm" / 10 ELSE NULL END;
  ELSIF NEW."lengthCm" IS DISTINCT FROM OLD."lengthCm" THEN
    NEW."lengthMm" := CASE WHEN NEW."lengthCm" BETWEEN 1 AND 214748364 THEN NEW."lengthCm" * 10 ELSE NULL END;
    legacy_changed := TRUE;
  END IF;
  IF NEW."widthMm" IS DISTINCT FROM OLD."widthMm" AND NEW."widthCm" IS DISTINCT FROM OLD."widthCm" THEN
    RAISE EXCEPTION 'Conflicting logistics representations: width' USING ERRCODE = '23514';
  ELSIF NEW."widthMm" IS DISTINCT FROM OLD."widthMm" THEN
    NEW."widthCm" := CASE WHEN NEW."widthMm" % 10 = 0 THEN NEW."widthMm" / 10 ELSE NULL END;
  ELSIF NEW."widthCm" IS DISTINCT FROM OLD."widthCm" THEN
    NEW."widthMm" := CASE WHEN NEW."widthCm" BETWEEN 1 AND 214748364 THEN NEW."widthCm" * 10 ELSE NULL END;
    legacy_changed := TRUE;
  END IF;
  IF NEW."heightMm" IS DISTINCT FROM OLD."heightMm" AND NEW."heightCm" IS DISTINCT FROM OLD."heightCm" THEN
    RAISE EXCEPTION 'Conflicting logistics representations: height' USING ERRCODE = '23514';
  ELSIF NEW."heightMm" IS DISTINCT FROM OLD."heightMm" THEN
    NEW."heightCm" := CASE WHEN NEW."heightMm" % 10 = 0 THEN NEW."heightMm" / 10 ELSE NULL END;
  ELSIF NEW."heightCm" IS DISTINCT FROM OLD."heightCm" THEN
    NEW."heightMm" := CASE WHEN NEW."heightCm" BETWEEN 1 AND 214748364 THEN NEW."heightCm" * 10 ELSE NULL END;
    legacy_changed := TRUE;
  END IF;

  IF legacy_changed OR (
    NEW."logisticsMeasuredAt" IS NOT DISTINCT FROM OLD."logisticsMeasuredAt" AND (
      NEW."weightGrams" IS DISTINCT FROM OLD."weightGrams" OR
      NEW."lengthMm" IS DISTINCT FROM OLD."lengthMm" OR
      NEW."widthMm" IS DISTINCT FROM OLD."widthMm" OR
      NEW."heightMm" IS DISTINCT FROM OLD."heightMm" OR
      NEW."shippingClass" IS DISTINCT FROM OLD."shippingClass"
    )
  ) THEN
    NEW."logisticsMeasuredAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProductVariant_sync_logistics"
  BEFORE INSERT OR UPDATE OF "weightGrams", "lengthCm", "widthCm", "heightCm",
  "lengthMm", "widthMm", "heightMm", "shippingClass", "logisticsMeasuredAt"
  ON "ProductVariant" FOR EACH ROW EXECUTE FUNCTION product_variant_sync_logistics();

COMMIT;
