-- Optional editorial metadata. Existing rows retain their generated metadata.
ALTER TABLE "Product"
  ADD COLUMN "seoTitle" VARCHAR(90),
  ADD COLUMN "seoDescription" VARCHAR(250),
  ADD COLUMN "seoFocusKeyword" VARCHAR(120),
  ADD COLUMN "seoOgTitle" VARCHAR(90),
  ADD COLUMN "seoOgDescription" VARCHAR(250);

ALTER TABLE "Category"
  ADD COLUMN "seoTitle" VARCHAR(90),
  ADD COLUMN "seoDescription" VARCHAR(250),
  ADD COLUMN "seoFocusKeyword" VARCHAR(120),
  ADD COLUMN "seoOgTitle" VARCHAR(90),
  ADD COLUMN "seoOgDescription" VARCHAR(250),
  ADD COLUMN "seoIntro" VARCHAR(1000),
  ADD COLUMN "seoBodyHtml" TEXT,
  ADD COLUMN "seoFaq" JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE "Brand"
  ADD COLUMN "seoTitle" VARCHAR(90),
  ADD COLUMN "seoDescription" VARCHAR(250),
  ADD COLUMN "seoFocusKeyword" VARCHAR(120),
  ADD COLUMN "seoOgTitle" VARCHAR(90),
  ADD COLUMN "seoOgDescription" VARCHAR(250),
  ADD COLUMN "seoIntro" VARCHAR(1000);

CREATE TABLE "SeoPage" (
  "key" VARCHAR(60) NOT NULL,
  "seoImageAssetId" TEXT,
  "seoTitle" VARCHAR(90),
  "seoDescription" VARCHAR(250),
  "seoFocusKeyword" VARCHAR(120),
  "seoOgTitle" VARCHAR(90),
  "seoOgDescription" VARCHAR(250),
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SeoPage_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "SeoPage_seoImageAssetId_idx" ON "SeoPage"("seoImageAssetId");
ALTER TABLE "SeoPage" ADD CONSTRAINT "SeoPage_seoImageAssetId_fkey" FOREIGN KEY ("seoImageAssetId") REFERENCES "ProductMedia"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
