BEGIN;

-- Product videos retain their separate posterMediaId requirement. Highlight
-- videos instead own a JPEG THUMBNAIL rendition and an MP4 PLAYBACK rendition;
-- the worker writes both renditions in the same transaction as READY.
ALTER TABLE "ProductMedia" DROP CONSTRAINT "ProductMedia_ready_metadata_check";
ALTER TABLE "ProductMedia" ADD CONSTRAINT "ProductMedia_ready_metadata_check" CHECK (
  "state" <> 'READY' OR (
    "bytes" IS NOT NULL AND "width" IS NOT NULL AND "height" IS NOT NULL AND
    "detectedMime" IS NOT NULL AND "checksumSha256" IS NOT NULL AND (
      ("kind" = 'IMAGE' AND "durationMs" IS NULL AND "hasAudio" IS NULL) OR
      ("kind" = 'VIDEO' AND "durationMs" IS NOT NULL AND "hasAudio" IS NOT NULL AND (
        ("assetScope" = 'HIGHLIGHT' AND "posterMediaId" IS NULL AND
          "declaredMime" = 'video/mp4' AND "detectedMime" = 'video/mp4' AND "durationMs" <= 30000) OR
        ("assetScope" <> 'HIGHLIGHT' AND "posterMediaId" IS NOT NULL)
      ))
    )
  )
);

COMMIT;
