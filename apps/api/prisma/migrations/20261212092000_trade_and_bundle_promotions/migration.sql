-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PromotionKind" ADD VALUE 'TIERED_UNIT_PRICE';
ALTER TYPE "PromotionKind" ADD VALUE 'FIXED_BUNDLE_PRICE';

-- AlterTable
ALTER TABLE "Promotion" ADD COLUMN     "bundleComponents" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "quantityTiers" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "tradeOnly" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_quantity_tiers_list" CHECK (
  jsonb_typeof("quantityTiers") = 'array'
  AND CASE WHEN "kind"::text = 'TIERED_UNIT_PRICE' THEN jsonb_array_length("quantityTiers") BETWEEN 1 AND 12 ELSE jsonb_array_length("quantityTiers") = 0 END
);
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_bundle_components_list" CHECK (
  jsonb_typeof("bundleComponents") = 'array'
  AND CASE WHEN "kind"::text = 'FIXED_BUNDLE_PRICE' THEN "amount" IS NOT NULL AND jsonb_array_length("bundleComponents") BETWEEN 2 AND 12 ELSE jsonb_array_length("bundleComponents") = 0 END
);
