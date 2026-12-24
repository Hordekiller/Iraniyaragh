BEGIN;
ALTER TABLE "ProductMedia" DROP CONSTRAINT "ProductMedia_scope_check";
ALTER TABLE "ProductMedia" ADD CONSTRAINT "ProductMedia_scope_check" CHECK (
  ("assetScope" = 'PRODUCT' AND "productId" IS NOT NULL) OR
  ("assetScope" IN ('STOREFRONT','BLOG') AND "productId" IS NULL AND "kind" = 'IMAGE' AND "role" = 'GALLERY') OR
  ("assetScope" = 'HIGHLIGHT' AND "productId" IS NULL AND "kind" = 'VIDEO' AND "role" = 'GALLERY')
);
COMMIT;
