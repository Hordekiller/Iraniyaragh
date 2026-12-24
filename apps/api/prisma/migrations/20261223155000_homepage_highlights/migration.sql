BEGIN;
CREATE TABLE "HomepageHighlightConfig" (
  "id" VARCHAR(32) PRIMARY KEY DEFAULT 'storefront',
  "version" INTEGER NOT NULL DEFAULT 0 CHECK ("version" >= 0),
  "groups" JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof("groups") = 'array'),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HomepageHighlightConfig_singleton" CHECK ("id" = 'storefront')
);
CREATE UNIQUE INDEX "ProductMedia_id_state_key" ON "ProductMedia"("id","state");
CREATE TABLE "HomepageHighlightMediaReference" (
  "configId" VARCHAR(32) NOT NULL REFERENCES "HomepageHighlightConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "mediaId" TEXT NOT NULL,
  "mediaState" "MediaState" NOT NULL DEFAULT 'READY' CHECK ("mediaState" = 'READY'),
  CONSTRAINT "HomepageHighlightMediaReference_mediaId_mediaState_fkey" FOREIGN KEY ("mediaId","mediaState") REFERENCES "ProductMedia"("id","state") ON DELETE RESTRICT ON UPDATE RESTRICT,
  PRIMARY KEY ("configId", "mediaId")
);
CREATE INDEX "HomepageHighlightMediaReference_mediaId_idx" ON "HomepageHighlightMediaReference"("mediaId");
CREATE TABLE "HomepageHighlightCommand" (
  "id" TEXT PRIMARY KEY,
  "actorId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "keyHash" CHAR(64) NOT NULL,
  "payloadHash" CHAR(64) NOT NULL,
  "response" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "HomepageHighlightCommand_actorId_keyHash_key" ON "HomepageHighlightCommand"("actorId", "keyHash");
COMMIT;
