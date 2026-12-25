CREATE TYPE "NewsletterChannel" AS ENUM ('SMS', 'EMAIL');

CREATE TABLE "NewsletterConsent" (
  "userId" TEXT NOT NULL,
  "channel" "NewsletterChannel" NOT NULL,
  "optedInAt" TIMESTAMP(3),
  "verifiedAt" TIMESTAMP(3),
  "consentVersion" VARCHAR(40) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NewsletterConsent_pkey" PRIMARY KEY ("userId", "channel"),
  CONSTRAINT "NewsletterConsent_state_check" CHECK (
    "version" > 0 AND ("optedInAt" IS NULL OR "verifiedAt" IS NOT NULL)
  ),
  CONSTRAINT "NewsletterConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "NewsletterConsent_channel_consentVersion_optedInAt_userId_idx" ON "NewsletterConsent"("channel", "consentVersion", "optedInAt", "userId");
