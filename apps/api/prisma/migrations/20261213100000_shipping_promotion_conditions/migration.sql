ALTER TABLE "Promotion"
  ADD COLUMN "shippingMinimumQuantity" INTEGER,
  ADD COLUMN "shippingMethodCode" VARCHAR(64),
  ADD CONSTRAINT "Promotion_shipping_conditions_check" CHECK (
    ("shippingMinimumQuantity" IS NULL OR "shippingMinimumQuantity" BETWEEN 1 AND 99999900)
    AND ("kind" = 'FREE_SHIPPING' OR ("shippingMinimumQuantity" IS NULL AND "shippingMethodCode" IS NULL))
  ),
  ADD CONSTRAINT "Promotion_shippingMethodCode_fkey" FOREIGN KEY ("shippingMethodCode")
    REFERENCES "ShippingMethod"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Promotion_shippingMethodCode_idx" ON "Promotion"("shippingMethodCode");
