CREATE TABLE "BlogDiscoveryIntent" (
  "slug" VARCHAR(250) PRIMARY KEY,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 5),
  "claim" UUID,
  "outcome" VARCHAR(16) CHECK ("outcome" IN ('ACCEPTED','DEAD','UNKNOWN')),
  "scheduled" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "BlogDiscoveryIntent_outcome_dueAt_idx" ON "BlogDiscoveryIntent" ("outcome","dueAt");

-- A newer change supersedes a pending retry or lease. A late acknowledgement
-- cannot consume the newer event because it must match the old claim token.
CREATE FUNCTION blog_discovery_enqueue(path_slug text, due timestamp, scheduled boolean)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO "BlogDiscoveryIntent" ("slug","dueAt","scheduled") VALUES ($1,$2,$3)
  ON CONFLICT ("slug") DO UPDATE SET "dueAt" = EXCLUDED."dueAt",
    "scheduled" = EXCLUDED."scheduled", "attempts" = 0, "claim" = NULL, "outcome" = NULL;
$$;

CREATE FUNCTION blog_discovery_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE instant timestamp := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF TG_OP <> 'INSERT' AND OLD."status" = 'PUBLISHED' AND
     (TG_OP = 'DELETE' OR NEW."status" <> 'PUBLISHED' OR OLD."slug" <> NEW."slug") THEN
    IF OLD."publishedAt" <= instant THEN
      PERFORM blog_discovery_enqueue(OLD."slug", instant, false);
    ELSE
      DELETE FROM "BlogDiscoveryIntent" WHERE "slug" = OLD."slug" AND "scheduled";
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW."status" = 'PUBLISHED' AND NEW."publishedAt" IS NOT NULL THEN
    PERFORM blog_discovery_enqueue(NEW."slug", greatest(instant, NEW."publishedAt"), NEW."publishedAt" > instant);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER blog_discovery_change AFTER INSERT OR UPDATE OR DELETE ON "BlogPost"
FOR EACH ROW EXECUTE FUNCTION blog_discovery_change();
