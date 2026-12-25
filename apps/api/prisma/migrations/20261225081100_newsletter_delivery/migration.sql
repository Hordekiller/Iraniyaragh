CREATE TYPE "NewsletterDeliveryStatus" AS ENUM ('PENDING', 'DISPATCHING', 'SUBMITTED', 'FAILED', 'UNKNOWN', 'SUPPRESSED');
CREATE TYPE "InboxCampaignChannel" AS ENUM ('IN_APP', 'SMS');
CREATE TYPE "InboxCampaignSegment" AS ENUM ('ALL', 'WITH_PREVIOUS_PAID_ORDER', 'WITHOUT_PREVIOUS_PAID_ORDER');
ALTER TABLE "InboxCampaign"
  ADD COLUMN "channel" "InboxCampaignChannel" NOT NULL DEFAULT 'IN_APP',
  ADD COLUMN "segment" "InboxCampaignSegment" NOT NULL DEFAULT 'ALL',
  ADD COLUMN "audienceCompletedAt" TIMESTAMP(3),
  ADD COLUMN "maxRecipients" INTEGER,
  ADD COLUMN "budgetIrr" INTEGER,
  ADD CONSTRAINT "InboxCampaign_sms_budget_check" CHECK (
    ("channel" = 'IN_APP' AND "maxRecipients" IS NULL AND "budgetIrr" IS NULL)
    OR ("channel" = 'SMS' AND "maxRecipients" IS NOT NULL AND "maxRecipients" BETWEEN 1 AND 1000 AND "budgetIrr" IS NOT NULL AND "budgetIrr" BETWEEN 1 AND 1000000000)
  );
CREATE TABLE "NewsletterDelivery" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sourceKey" VARCHAR(160) NOT NULL,
  "campaignId" TEXT,
  "channel" "NewsletterChannel" NOT NULL,
  "status" "NewsletterDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "consentGeneration" INTEGER NOT NULL,
  "content" VARCHAR(200) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "estimatedMaxCostIrr" INTEGER,
  "providerMessageId" VARCHAR(32),
  "providerPackId" VARCHAR(36),
  "resultReason" VARCHAR(40),
  "unsubscribeTokenHash" CHAR(64),
  CONSTRAINT "NewsletterDelivery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NewsletterDelivery_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "NewsletterDelivery_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "InboxCampaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NewsletterDelivery_generation_check" CHECK ("consentGeneration" > 0),
  CONSTRAINT "NewsletterDelivery_evidence_check" CHECK (
    ("status" = 'PENDING' AND "unsubscribeTokenHash" IS NULL AND "claimedAt" IS NULL AND "completedAt" IS NULL AND "estimatedMaxCostIrr" IS NULL)
    OR ("status" = 'SUPPRESSED' AND "unsubscribeTokenHash" IS NULL AND "completedAt" IS NOT NULL AND "claimedAt" IS NULL AND "estimatedMaxCostIrr" IS NULL)
    OR ("status" = 'DISPATCHING' AND "unsubscribeTokenHash" IS NOT NULL AND "claimedAt" IS NOT NULL AND "estimatedMaxCostIrr" IS NOT NULL AND "estimatedMaxCostIrr" > 0 AND "completedAt" IS NULL)
    OR ("status" IN ('SUBMITTED','FAILED','UNKNOWN') AND "unsubscribeTokenHash" IS NOT NULL AND "claimedAt" IS NOT NULL AND "estimatedMaxCostIrr" IS NOT NULL AND "estimatedMaxCostIrr" > 0 AND "completedAt" IS NOT NULL)
  ),
  CONSTRAINT "NewsletterDelivery_provider_result_check" CHECK (
    ("status" = 'SUBMITTED' AND "providerMessageId" IS NOT NULL AND "providerPackId" IS NOT NULL)
    OR ("status" <> 'SUBMITTED' AND "providerMessageId" IS NULL AND "providerPackId" IS NULL)
  )
);
CREATE UNIQUE INDEX "NewsletterDelivery_userId_channel_sourceKey_key" ON "NewsletterDelivery"("userId","channel","sourceKey");
CREATE INDEX "NewsletterDelivery_status_expiresAt_createdAt_idx" ON "NewsletterDelivery"("status","expiresAt","createdAt");
CREATE INDEX "NewsletterDelivery_channel_claimedAt_userId_idx" ON "NewsletterDelivery"("channel","claimedAt","userId");
CREATE INDEX "NewsletterDelivery_campaignId_status_idx" ON "NewsletterDelivery"("campaignId","status");
CREATE UNIQUE INDEX "NewsletterDelivery_unsubscribeTokenHash_key" ON "NewsletterDelivery"("unsubscribeTokenHash");
