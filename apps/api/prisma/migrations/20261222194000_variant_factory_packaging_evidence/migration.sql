-- Additive, nullable SKU packaging evidence. No guessed backfill, inventory
-- quantity reinterpretation, or executable shipping policy.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "SkuPackingOrientation" AS ENUM ('FIXED', 'UPRIGHT_90', 'ALL_ORTHOGONAL');
CREATE TYPE "SkuPackingStacking" AS ENUM ('SINGLE_LAYER_ONLY', 'STACKING_ALLOWED');
CREATE TYPE "SkuPackingMixing" AS ENUM ('DEDICATED', 'SAME_GROUP');

ALTER TABLE "ProductVariant"
  ADD COLUMN "factoryPackUnits" INTEGER,
  ADD COLUMN "factoryPackGrossGrams" INTEGER,
  ADD COLUMN "factoryPackLengthMm" INTEGER,
  ADD COLUMN "factoryPackWidthMm" INTEGER,
  ADD COLUMN "factoryPackHeightMm" INTEGER,
  ADD COLUMN "cartonUnits" INTEGER,
  ADD COLUMN "cartonGrossGrams" INTEGER,
  ADD COLUMN "cartonLengthMm" INTEGER,
  ADD COLUMN "cartonWidthMm" INTEGER,
  ADD COLUMN "cartonHeightMm" INTEGER,
  ADD COLUMN "cartonContainsFactoryPacks" BOOLEAN,
  ADD COLUMN "packingOrientation" "SkuPackingOrientation",
  ADD COLUMN "packingStacking" "SkuPackingStacking",
  ADD COLUMN "packingMixing" "SkuPackingMixing",
  ADD COLUMN "packingCompatibilityGroup" VARCHAR(128),
  ADD COLUMN "packingMeasuredAt" TIMESTAMP(3);

-- Separate piece count from measured gross+outer envelope: a known count
-- does not imply known dimensions or measured weight.
ALTER TABLE "ProductVariant"
  ADD CONSTRAINT "ProductVariant_factory_pack_complete_group" CHECK (
    ("factoryPackUnits" IS NULL AND "factoryPackGrossGrams" IS NULL AND "factoryPackLengthMm" IS NULL AND "factoryPackWidthMm" IS NULL AND "factoryPackHeightMm" IS NULL)
    OR ("factoryPackUnits" IS NOT NULL AND "factoryPackUnits" > 0 AND (
      ("factoryPackGrossGrams" IS NULL AND "factoryPackLengthMm" IS NULL AND "factoryPackWidthMm" IS NULL AND "factoryPackHeightMm" IS NULL)
      OR ("factoryPackGrossGrams" IS NOT NULL AND "factoryPackGrossGrams" > 0 AND
          "factoryPackLengthMm" IS NOT NULL AND "factoryPackLengthMm" > 0 AND
          "factoryPackWidthMm" IS NOT NULL AND "factoryPackWidthMm" > 0 AND
          "factoryPackHeightMm" IS NOT NULL AND "factoryPackHeightMm" > 0)
    ))
  ) NOT VALID,
  ADD CONSTRAINT "ProductVariant_carton_complete_group" CHECK (
    ("cartonUnits" IS NULL AND "cartonGrossGrams" IS NULL AND "cartonLengthMm" IS NULL AND "cartonWidthMm" IS NULL AND "cartonHeightMm" IS NULL)
    OR ("cartonUnits" IS NOT NULL AND "cartonUnits" > 0 AND (
      ("cartonGrossGrams" IS NULL AND "cartonLengthMm" IS NULL AND "cartonWidthMm" IS NULL AND "cartonHeightMm" IS NULL)
      OR ("cartonGrossGrams" IS NOT NULL AND "cartonGrossGrams" > 0 AND
          "cartonLengthMm" IS NOT NULL AND "cartonLengthMm" > 0 AND
          "cartonWidthMm" IS NOT NULL AND "cartonWidthMm" > 0 AND
          "cartonHeightMm" IS NOT NULL AND "cartonHeightMm" > 0)
    ))
  ) NOT VALID,
  ADD CONSTRAINT "ProductVariant_nested_carton_whole_packs" CHECK (
    ("cartonUnits" IS NOT NULL OR "cartonContainsFactoryPacks" IS NULL) AND
    ("cartonContainsFactoryPacks" IS DISTINCT FROM TRUE OR
      ("factoryPackUnits" IS NOT NULL AND "factoryPackUnits" > 0 AND "cartonUnits" IS NOT NULL AND
       "cartonUnits" >= "factoryPackUnits" AND "cartonUnits" % NULLIF("factoryPackUnits", 0) = 0 AND
       ("factoryPackGrossGrams" IS NULL OR "cartonGrossGrams" IS NULL OR
        "cartonGrossGrams"::BIGINT >= ("cartonUnits" / NULLIF("factoryPackUnits", 0))::BIGINT * "factoryPackGrossGrams"::BIGINT)))
  ) NOT VALID,
  ADD CONSTRAINT "ProductVariant_packing_handling_complete_group" CHECK (
    ("packingOrientation" IS NULL AND "packingStacking" IS NULL AND "packingMixing" IS NULL AND "packingCompatibilityGroup" IS NULL)
    OR ("packingOrientation" IS NOT NULL AND "packingStacking" IS NOT NULL AND "packingMixing" IS NOT NULL AND (
      ("packingMixing" = 'DEDICATED' AND "packingCompatibilityGroup" IS NULL)
      OR ("packingMixing" = 'SAME_GROUP' AND "packingCompatibilityGroup" IS NOT NULL
          AND "packingCompatibilityGroup" ~ '^[A-Za-z0-9._:-]{1,128}$')
    ))
  ) NOT VALID,
  ADD CONSTRAINT "ProductVariant_packing_verified_evidence" CHECK (
    "packingMeasuredAt" IS NULL OR (
      "inventoryUnit" = 'PIECE' AND "logisticsMeasuredAt" IS NOT NULL AND
      "packingMeasuredAt" >= "logisticsMeasuredAt" AND
      "weightGrams" IS NOT NULL AND "weightGrams" > 0 AND
      "packingOrientation" IS NOT NULL AND "packingStacking" IS NOT NULL AND "packingMixing" IS NOT NULL AND
      ("shippingClass" IS DISTINCT FROM 'FRAGILE' OR "packingMixing" = 'DEDICATED') AND
      ("factoryPackGrossGrams" IS NULL OR "factoryPackGrossGrams"::BIGINT >= "factoryPackUnits"::BIGINT * "weightGrams"::BIGINT) AND
      ("cartonGrossGrams" IS NULL OR "cartonGrossGrams"::BIGINT >= "cartonUnits"::BIGINT * "weightGrams"::BIGINT)
    )
  ) NOT VALID;

-- Trigger name sorts AFTER ProductVariant_sync_logistics. Old cm writers
-- and custom-door base unit changes must invalidate packing attestation even
-- when they do not increment the variant version. Preserve unverified facts.
CREATE FUNCTION product_variant_invalidate_packing() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- A stock-unit change changes the meaning of net unit measurements too.
  IF NEW."inventoryUnit" IS DISTINCT FROM OLD."inventoryUnit" THEN
    NEW."logisticsMeasuredAt" := NULL;
  END IF;
  IF NEW."inventoryUnit" IS DISTINCT FROM OLD."inventoryUnit"
      OR NEW."weightGrams" IS DISTINCT FROM OLD."weightGrams"
      OR NEW."lengthCm" IS DISTINCT FROM OLD."lengthCm"
      OR NEW."widthCm" IS DISTINCT FROM OLD."widthCm"
      OR NEW."heightCm" IS DISTINCT FROM OLD."heightCm"
      OR NEW."lengthMm" IS DISTINCT FROM OLD."lengthMm"
      OR NEW."widthMm" IS DISTINCT FROM OLD."widthMm"
      OR NEW."heightMm" IS DISTINCT FROM OLD."heightMm"
      OR NEW."shippingClass" IS DISTINCT FROM OLD."shippingClass"
      OR NEW."logisticsMeasuredAt" IS DISTINCT FROM OLD."logisticsMeasuredAt" THEN
    NEW."packingMeasuredAt" := NULL;
  ELSIF NEW."packingMeasuredAt" IS NOT DISTINCT FROM OLD."packingMeasuredAt" AND (
      NEW."factoryPackUnits" IS DISTINCT FROM OLD."factoryPackUnits"
      OR NEW."factoryPackGrossGrams" IS DISTINCT FROM OLD."factoryPackGrossGrams"
      OR NEW."factoryPackLengthMm" IS DISTINCT FROM OLD."factoryPackLengthMm"
      OR NEW."factoryPackWidthMm" IS DISTINCT FROM OLD."factoryPackWidthMm"
      OR NEW."factoryPackHeightMm" IS DISTINCT FROM OLD."factoryPackHeightMm"
      OR NEW."cartonUnits" IS DISTINCT FROM OLD."cartonUnits"
      OR NEW."cartonGrossGrams" IS DISTINCT FROM OLD."cartonGrossGrams"
      OR NEW."cartonLengthMm" IS DISTINCT FROM OLD."cartonLengthMm"
      OR NEW."cartonWidthMm" IS DISTINCT FROM OLD."cartonWidthMm"
      OR NEW."cartonHeightMm" IS DISTINCT FROM OLD."cartonHeightMm"
      OR NEW."cartonContainsFactoryPacks" IS DISTINCT FROM OLD."cartonContainsFactoryPacks"
      OR NEW."packingOrientation" IS DISTINCT FROM OLD."packingOrientation"
      OR NEW."packingStacking" IS DISTINCT FROM OLD."packingStacking"
      OR NEW."packingMixing" IS DISTINCT FROM OLD."packingMixing"
      OR NEW."packingCompatibilityGroup" IS DISTINCT FROM OLD."packingCompatibilityGroup"
    ) THEN
    NEW."packingMeasuredAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProductVariant_sync_packaging"
  BEFORE UPDATE OF "inventoryUnit", "weightGrams", "lengthCm", "widthCm", "heightCm", "lengthMm", "widthMm", "heightMm", "shippingClass", "logisticsMeasuredAt", "factoryPackUnits", "factoryPackGrossGrams", "factoryPackLengthMm", "factoryPackWidthMm", "factoryPackHeightMm", "cartonUnits", "cartonGrossGrams", "cartonLengthMm", "cartonWidthMm", "cartonHeightMm", "cartonContainsFactoryPacks", "packingOrientation", "packingStacking", "packingMixing", "packingCompatibilityGroup", "packingMeasuredAt"
  ON "ProductVariant" FOR EACH ROW EXECUTE FUNCTION product_variant_invalidate_packing();

COMMIT;
