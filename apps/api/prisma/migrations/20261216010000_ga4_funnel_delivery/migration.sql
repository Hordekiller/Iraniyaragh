CREATE TABLE "Ga4FunnelDelivery" (
    "key" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'CLAIMED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "Ga4FunnelDelivery_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "Ga4FunnelConsent" (
    "digest" TEXT PRIMARY KEY,
    "version" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "Ga4FunnelConsent_expiresAt_idx" ON "Ga4FunnelConsent"("expiresAt");

CREATE TABLE "Ga4FunnelContext" (
    "orderId" TEXT NOT NULL,
    "consentDigest" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Ga4FunnelContext_pkey" PRIMARY KEY ("orderId")
);
CREATE INDEX "Ga4FunnelContext_expiresAt_idx" ON "Ga4FunnelContext"("expiresAt");
ALTER TABLE "Ga4FunnelContext" ADD CONSTRAINT "Ga4FunnelContext_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Ga4FunnelContext" ADD CONSTRAINT "Ga4FunnelContext_consentDigest_fkey"
    FOREIGN KEY ("consentDigest") REFERENCES "Ga4FunnelConsent"("digest") ON DELETE CASCADE ON UPDATE CASCADE;
