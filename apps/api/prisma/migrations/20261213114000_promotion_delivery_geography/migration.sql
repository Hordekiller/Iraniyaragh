ALTER TABLE "Promotion"
  ADD COLUMN "shippingGeography" JSONB,
  ADD CONSTRAINT "Promotion_shipping_geography_check" CHECK (
    "shippingGeography" IS NULL OR ("kind" = 'FREE_SHIPPING' AND jsonb_typeof("shippingGeography") = 'object')
  );
