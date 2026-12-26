-- Existing accepted effects are untouched and are not backfilled.
ALTER TABLE "OutboxEffect" ADD COLUMN "smsDeliveryState" VARCHAR(32),
 ADD COLUMN "smsDeliveryCheckedAt" TIMESTAMP(3),
 ADD COLUMN "smsDeliveryNextCheckAt" TIMESTAMP(3),
 ADD COLUMN "smsDeliveryCheckCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "OutboxEffect" ADD CONSTRAINT "OutboxEffect_sms_delivery_evidence_check" CHECK (
  "smsDeliveryCheckCount" BETWEEN 0 AND 8 AND (
    ("smsDeliveryState" IS NULL AND "smsDeliveryCheckCount" = 0 AND "smsDeliveryCheckedAt" IS NULL AND "smsDeliveryNextCheckAt" IS NULL)
    OR ("smsDeliveryState" IS NOT NULL AND "status" = 'COMPLETED' AND "lastResultCode" IS NOT NULL AND "lastResultCode" = 'accepted'
      AND "providerMessageId" IS NOT NULL AND "lastAttemptAt" IS NOT NULL
      AND "smsDeliveryState" IN ('accepted','telecom_processing','carrier_received','handset_delivered','handset_not_delivered','telecom_not_reached','delivery_error','blacklisted','unknown')
      AND ("smsDeliveryCheckCount" = 0 OR "smsDeliveryCheckedAt" IS NOT NULL)
      AND ("smsDeliveryCheckCount" < 8 OR "smsDeliveryNextCheckAt" IS NULL)
      AND ("smsDeliveryState" NOT IN ('handset_delivered','handset_not_delivered','telecom_not_reached','delivery_error','blacklisted') OR "smsDeliveryNextCheckAt" IS NULL))
  )
);
CREATE INDEX "OutboxEffect_smsDeliveryNextCheckAt_smsDeliveryCheckCount_idx" ON "OutboxEffect"("smsDeliveryNextCheckAt", "smsDeliveryCheckCount");
CREATE INDEX "OutboxEffect_smsDeliveryState_lastAttemptAt_idx" ON "OutboxEffect"("smsDeliveryState", "lastAttemptAt");
CREATE TABLE "SmsDeliveryPollLease" (
  "id" VARCHAR(32) PRIMARY KEY,
  "nextPollAt" TIMESTAMP(3) NOT NULL
);
INSERT INTO "SmsDeliveryPollLease" ("id","nextPollAt") VALUES ('transactional-dlr','1970-01-01T00:00:00.000');
