-- Additive, no historical opt-in or queued invitations.
CREATE TABLE "ReviewInvitationConsent" (
    "userId" TEXT NOT NULL,
    "optedInAt" TIMESTAMP(3),
    "policyVersion" VARCHAR(40) NOT NULL,
    "newsletterGeneration" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReviewInvitationConsent_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "ReviewInvitationConsent_userId_fkey" FOREIGN KEY ("userId")
      REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE "NewsletterDelivery"
  ADD COLUMN "reviewConsentGeneration" INTEGER,
  ADD COLUMN "reviewOrderId" TEXT;
CREATE UNIQUE INDEX "NewsletterDelivery_userId_channel_reviewOrderId_key"
  ON "NewsletterDelivery"("userId", "channel", "reviewOrderId");
