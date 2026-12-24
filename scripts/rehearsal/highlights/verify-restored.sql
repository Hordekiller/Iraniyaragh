DO $$ DECLARE violated_constraint text; BEGIN
 IF current_database() NOT IN ('highlights_upgrade_test','highlights_restored_test') THEN RAISE EXCEPTION 'Wrong rehearsal database'; END IF;
 IF (SELECT count(*) FROM "HomepageHighlightConfig" WHERE id='storefront' AND version=1 AND "groups"->0->>'id'='rehearsal-group') <> 1 THEN RAISE EXCEPTION 'Story configuration missing'; END IF;
 IF (SELECT count(*) FROM "HomepageHighlightCommand" WHERE id='rehearsal-command' AND "response"->>'version'='1') <> 1 THEN RAISE EXCEPTION 'Idempotency record missing'; END IF;
 IF (SELECT count(*) FROM "HomepageHighlightMediaReference" WHERE "configId"='storefront' AND "mediaId" IN ('rehearsal-cover','rehearsal-highlight-video') AND "mediaState"='READY') <> 2 THEN RAISE EXCEPTION 'Ready references missing'; END IF;
 IF (SELECT count(*) FROM "ProductMedia" WHERE id='rehearsal-highlight-video' AND "assetScope"='HIGHLIGHT' AND state='READY' AND "posterMediaId" IS NULL AND "durationMs"=2000) <> 1 THEN RAISE EXCEPTION 'Highlight metadata missing'; END IF;
 IF (SELECT count(*) FROM "ProductMediaRendition" WHERE "mediaId"='rehearsal-highlight-video' AND ((purpose='VIDEO_PLAYBACK' AND format='mp4' AND "checksumSha256"=repeat('d',64)) OR (purpose='THUMBNAIL' AND format='jpeg' AND "checksumSha256"=repeat('e',64)))) <> 2 THEN RAISE EXCEPTION 'Highlight rendition metadata missing'; END IF;
 -- Negative controls run in exception subtransactions; a successful invalid update raises a distinct failure.
 BEGIN
   UPDATE "ProductMedia" SET "posterMediaId"=NULL WHERE id='rehearsal-legacy-video';
   RAISE EXCEPTION 'Legacy video accepted missing poster';
 EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
   IF violated_constraint <> 'ProductMedia_ready_metadata_check' THEN RAISE; END IF;
 END;
 BEGIN
   UPDATE "ProductMedia" SET "durationMs"=30001 WHERE id='rehearsal-highlight-video';
   RAISE EXCEPTION 'Invalid highlight duration accepted';
 EXCEPTION WHEN check_violation THEN
   GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
   IF violated_constraint <> 'ProductMedia_ready_metadata_check' THEN RAISE; END IF;
 END;
 BEGIN
   UPDATE "ProductMedia" SET state='ARCHIVED',"archivedAt"=CURRENT_TIMESTAMP WHERE id='rehearsal-cover';
   RAISE EXCEPTION 'Referenced cover archive accepted';
 EXCEPTION WHEN foreign_key_violation OR SQLSTATE '23001' THEN
   GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
   IF violated_constraint <> 'HomepageHighlightMediaReference_mediaId_mediaState_fkey' THEN RAISE; END IF;
 END;
 BEGIN
   DELETE FROM "ProductMedia" WHERE id='rehearsal-highlight-video';
   RAISE EXCEPTION 'Referenced video deletion accepted';
 EXCEPTION WHEN foreign_key_violation OR SQLSTATE '23001' THEN
   GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
   IF violated_constraint <> 'HomepageHighlightMediaReference_mediaId_mediaState_fkey' THEN RAISE; END IF;
 END;
END $$;
SELECT jsonb_build_object(
 'config',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM "HomepageHighlightConfig" c),
 'commands',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM "HomepageHighlightCommand" c),
 'references',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r."configId",r."mediaId") FROM "HomepageHighlightMediaReference" r),
 'video',(SELECT to_jsonb(m) FROM "ProductMedia" m WHERE m.id='rehearsal-highlight-video'),
 'renditions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM "ProductMediaRendition" r WHERE r."mediaId"='rehearsal-highlight-video')
)::text;
