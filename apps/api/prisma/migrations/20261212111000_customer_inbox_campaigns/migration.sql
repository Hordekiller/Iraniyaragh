-- CreateTable
CREATE TABLE "InboxCampaignConsent" (
    "userId" TEXT NOT NULL,
    "optedInAt" TIMESTAMP(3),

    CONSTRAINT "InboxCampaignConsent_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "InboxCampaign" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "body" VARCHAR(400) NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "cancelledAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastUserId" TEXT,
    "delivered" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "InboxCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboxCampaign_cancelledAt_completedAt_startsAt_id_idx" ON "InboxCampaign"("cancelledAt", "completedAt", "startsAt", "id");

-- AddForeignKey
ALTER TABLE "InboxCampaignConsent" ADD CONSTRAINT "InboxCampaignConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "InboxCampaign" ADD CONSTRAINT "InboxCampaign_valid_interval" CHECK ("startsAt" < "endsAt"),
  ADD CONSTRAINT "InboxCampaign_delivery_nonnegative" CHECK (delivered >= 0);
