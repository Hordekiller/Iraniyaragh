BEGIN;

ALTER TABLE "ProductMedia" DROP CONSTRAINT "ProductMedia_scope_check";
ALTER TABLE "ProductMedia" ADD CONSTRAINT "ProductMedia_scope_check" CHECK (
  ("assetScope" = 'PRODUCT' AND "productId" IS NOT NULL) OR
  ("assetScope" IN ('STOREFRONT', 'BLOG') AND "productId" IS NULL AND "kind" = 'IMAGE' AND "role" = 'GALLERY')
);

CREATE TABLE "BlogBodyImage" (
  "postId" TEXT NOT NULL,
  "mediaId" TEXT NOT NULL,
  CONSTRAINT "BlogBodyImage_pkey" PRIMARY KEY ("postId", "mediaId"),
  CONSTRAINT "BlogBodyImage_postId_fkey" FOREIGN KEY ("postId") REFERENCES "BlogPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BlogBodyImage_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "ProductMedia"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "BlogBodyImage_mediaId_idx" ON "BlogBodyImage"("mediaId");
CREATE INDEX "BlogPost_coverMediaId_idx" ON "BlogPost"("coverMediaId");

-- The previous writer emitted this exact opening sequence for resolved images.
INSERT INTO "BlogBodyImage" ("postId", "mediaId")
SELECT DISTINCT post."id", media."id"
FROM "BlogPost" post
CROSS JOIN LATERAL regexp_matches(post."bodyHtml", '<img data-media-id="([A-Za-z0-9_-]{1,128})"', 'g') AS image(parts)
JOIN "ProductMedia" media ON media."id" = image.parts[1];

COMMIT;
