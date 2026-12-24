DO $$ BEGIN
  IF current_database() <> 'highlights_upgrade_test' THEN RAISE EXCEPTION 'Wrong rehearsal database'; END IF;
END $$;
-- Synthetic metadata only: the separate real HTTP/media CI tests upload and stream MP4 bytes.
BEGIN;
INSERT INTO "ProductMedia" ("id", "assetScope", "kind", "state", "role", "position", "objectKey", "originalFilename", "declaredMime", "declaredBytes", "detectedMime", "bytes", "width", "height", "durationMs", "hasAudio", "checksumSha256", "createdById", "uploadExpiresAt", "updatedAt") VALUES
 ('rehearsal-highlight-video', 'HIGHLIGHT', 'VIDEO', 'READY', 'GALLERY', 0, 'synthetic/highlight.mp4', 'highlight.mp4', 'video/mp4', 200, 'video/mp4', 200, 320, 240, 2000, false, repeat('d',64), 'highlight-rehearsal-actor', '2026-12-24 10:00:00', '2026-12-23 10:00:00');
INSERT INTO "ProductMediaRendition" ("id", "mediaId", "purpose", "format", "objectKey", "bytes", "width", "height", "checksumSha256") VALUES
 ('rehearsal-highlight-playback','rehearsal-highlight-video','VIDEO_PLAYBACK','mp4','synthetic/highlight-playback.mp4',200,320,240,repeat('d',64)),
 ('rehearsal-highlight-thumb','rehearsal-highlight-video','THUMBNAIL','jpeg','synthetic/highlight-thumb.jpg',100,320,240,repeat('e',64));
INSERT INTO "HomepageHighlightConfig" ("id","version","groups","updatedAt") VALUES ('storefront',1,'[{"id":"rehearsal-group","title":"Synthetic story","enabled":true,"publishAt":null,"unpublishAt":null,"coverMediaId":"rehearsal-cover","slides":[{"id":"rehearsal-slide","kind":"VIDEO","mediaId":"rehearsal-highlight-video","alt":"Synthetic video","caption":null,"href":null,"ctaLabel":null}]}]'::jsonb,'2026-12-23 10:00:00');
INSERT INTO "HomepageHighlightMediaReference" ("configId","mediaId") VALUES ('storefront','rehearsal-cover'),('storefront','rehearsal-highlight-video');
INSERT INTO "HomepageHighlightCommand" ("id","actorId","keyHash","payloadHash","response") VALUES ('rehearsal-command','highlight-rehearsal-actor',repeat('a',64),repeat('b',64),'{"version":1}'::jsonb);
COMMIT;
