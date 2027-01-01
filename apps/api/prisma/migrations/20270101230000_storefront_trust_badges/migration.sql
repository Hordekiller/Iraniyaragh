CREATE TABLE "StorefrontTrustBadgeConfig" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'storefront',
    "version" INTEGER NOT NULL DEFAULT 0 CHECK ("version" >= 0),
    "approvedDomains" JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof("approvedDomains") = 'array'),
    "badges" JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof("badges") = 'array'),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StorefrontTrustBadgeConfig_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StorefrontTrustBadgeConfig_singleton" CHECK ("id" = 'storefront')
);
CREATE TABLE "StorefrontTrustBadgeMediaReference" (
    "configId" VARCHAR(32) NOT NULL,
    "mediaId" TEXT NOT NULL,
    "mediaState" "MediaState" NOT NULL DEFAULT 'READY' CHECK ("mediaState" = 'READY'),
    CONSTRAINT "StorefrontTrustBadgeMediaReference_pkey" PRIMARY KEY ("configId", "mediaId"),
    CONSTRAINT "StorefrontTrustBadgeMediaReference_configId_fkey" FOREIGN KEY ("configId") REFERENCES "StorefrontTrustBadgeConfig"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StorefrontTrustBadgeMediaReference_mediaId_mediaState_fkey" FOREIGN KEY ("mediaId", "mediaState") REFERENCES "ProductMedia"("id", "state") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX "StorefrontTrustBadgeMediaReference_mediaId_idx" ON "StorefrontTrustBadgeMediaReference"("mediaId");
