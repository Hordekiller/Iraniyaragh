-- Older quotes lack the discount split. No evidence can be inferred for them.
ALTER TABLE "ShippingQuote"
  ADD COLUMN "shippingDiscount" BIGINT,
  ADD CONSTRAINT "ShippingQuote_shippingDiscount_bounds" CHECK (
    "shippingDiscount" IS NULL OR (
      "shippingDiscount" >= 0
      AND "shippingDiscount" <= "amount"
      AND "shippingDiscount" <= "promotionDiscount"
    )
  );
