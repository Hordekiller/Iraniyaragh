CREATE TABLE "PageIntroRevision" (
    "page" VARCHAR(32) NOT NULL,
    "version" INTEGER NOT NULL CHECK ("version" > 0),
    "action" VARCHAR(12) NOT NULL CHECK ("action" IN ('draft','restore','publish')),
    "draft" VARCHAR(300),
    "published" VARCHAR(300),
    "commandHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PageIntroRevision_pkey" PRIMARY KEY ("page", "version")
);
CREATE INDEX "PageIntroRevision_page_action_version_idx" ON "PageIntroRevision"("page", "action", "version");
