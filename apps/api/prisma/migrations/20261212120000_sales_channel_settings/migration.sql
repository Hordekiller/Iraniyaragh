-- CreateEnum
CREATE TYPE "SalesChannelOnboarding" AS ENUM ('NOT_REGISTERED', 'SUBMITTED', 'APPROVED', 'LIVE', 'PAUSED');

-- CreateTable
CREATE TABLE "SalesChannelSetting" (
    "channel" "SalesSource" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "onboarding" "SalesChannelOnboarding" NOT NULL DEFAULT 'NOT_REGISTERED',
    "merchantReference" VARCHAR(120),
    "trackingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "sampleProductIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "SalesChannelSetting_pkey" PRIMARY KEY ("channel")
);


ALTER TABLE "SalesChannelSetting" ADD CONSTRAINT "SalesChannelSetting_marketplace_only"
  CHECK ("channel" IN ('TOROB', 'EMALLS')),
  ADD CONSTRAINT "SalesChannelSetting_sample_bound"
  CHECK (cardinality("sampleProductIds") <= 12);
