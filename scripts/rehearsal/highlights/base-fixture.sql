-- Synthetic legacy data, in the isolated release rehearsal database only.
DO $$ BEGIN
  IF current_database() <> 'highlights_upgrade_test' THEN RAISE EXCEPTION 'Wrong rehearsal database'; END IF;
END $$;
INSERT INTO "User" ("id", "email", "updatedAt") VALUES ('highlight-rehearsal-actor', 'highlight-rehearsal@example.test', '2026-12-23 10:00:00');
INSERT INTO "Product" ("id", "name", "slug", "updatedAt") VALUES ('highlight-rehearsal-product', 'Synthetic hardware', 'highlight-rehearsal-product', '2026-12-23 10:00:00');
INSERT INTO "ProductMedia" ("id", "assetScope", "productId", "kind", "state", "role", "position", "objectKey", "originalFilename", "declaredMime", "declaredBytes", "detectedMime", "bytes", "width", "height", "durationMs", "hasAudio", "posterMediaId", "checksumSha256", "createdById", "uploadExpiresAt", "updatedAt") VALUES
 ('rehearsal-cover', 'STOREFRONT', NULL, 'IMAGE', 'READY', 'GALLERY', 0, 'synthetic/cover.jpg', 'cover.jpg', 'image/jpeg', 100, 'image/jpeg', 100, 320, 240, NULL, NULL, NULL, repeat('a',64), 'highlight-rehearsal-actor', '2026-12-24 10:00:00', '2026-12-23 10:00:00'),
 ('rehearsal-legacy-poster', 'PRODUCT', 'highlight-rehearsal-product', 'IMAGE', 'READY', 'VIDEO_POSTER', 0, 'synthetic/legacy-poster.jpg', 'poster.jpg', 'image/jpeg', 100, 'image/jpeg', 100, 320, 240, NULL, NULL, NULL, repeat('b',64), 'highlight-rehearsal-actor', '2026-12-24 10:00:00', '2026-12-23 10:00:00'),
 ('rehearsal-legacy-video', 'PRODUCT', 'highlight-rehearsal-product', 'VIDEO', 'READY', 'GALLERY', 1, 'synthetic/legacy-video.mp4', 'video.mp4', 'video/mp4', 100, 'video/mp4', 100, 320, 240, 2000, false, 'rehearsal-legacy-poster', repeat('c',64), 'highlight-rehearsal-actor', '2026-12-24 10:00:00', '2026-12-23 10:00:00');
INSERT INTO "ProductMediaRendition" ("id", "mediaId", "purpose", "format", "objectKey", "bytes", "width", "height", "checksumSha256") VALUES
 ('rehearsal-cover-thumb', 'rehearsal-cover', 'THUMBNAIL', 'jpeg', 'synthetic/cover-thumb.jpg', 100, 320, 240, repeat('a',64)),
 ('rehearsal-legacy-playback', 'rehearsal-legacy-video', 'VIDEO_PLAYBACK', 'mp4', 'synthetic/legacy-playback.mp4', 100, 320, 240, repeat('c',64));
