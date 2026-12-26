-- Marketing receipts are additive and historical dispatches remain unknown.
ALTER TABLE "NewsletterDelivery" ADD COLUMN "reportState" VARCHAR(32),
 ADD COLUMN "reportLineNumber" BIGINT,
 ADD COLUMN "reportCheckedAt" TIMESTAMP(3),
 ADD COLUMN "reportNextCheckAt" TIMESTAMP(3),
 ADD COLUMN "reportCheckCount" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "providerReportedCost" DECIMAL(30,8);
ALTER TABLE "NewsletterDelivery" ADD CONSTRAINT "NewsletterDelivery_report_evidence_check" CHECK (
 "reportCheckCount" BETWEEN 0 AND 8 AND (
 ("reportState" IS NULL AND "reportLineNumber" IS NULL AND "reportCheckCount"=0 AND "reportCheckedAt" IS NULL AND "reportNextCheckAt" IS NULL AND "providerReportedCost" IS NULL)
 OR ("reportState" IS NOT NULL AND "status"='SUBMITTED' AND "channel"='SMS' AND "providerMessageId" IS NOT NULL AND "claimedAt" IS NOT NULL
 AND "reportLineNumber" IS NOT NULL AND "reportLineNumber">0
 AND "reportState" IN ('accepted','unknown','telecom_processing','carrier_received','handset_delivered','handset_not_delivered','telecom_not_reached','delivery_error','blacklisted')
 AND ("reportCheckCount"=0 OR "reportCheckedAt" IS NOT NULL)
 AND ("reportCheckCount"<8 OR "reportNextCheckAt" IS NULL)
 AND ("providerReportedCost" IS NULL OR ("providerReportedCost">=0 AND "reportCheckCount">0))
 AND ("reportState" NOT IN ('handset_delivered','handset_not_delivered','telecom_not_reached','delivery_error','blacklisted') OR "reportNextCheckAt" IS NULL))
 ));
CREATE INDEX "NewsletterDelivery_reportNextCheckAt_reportCheckCount_idx" ON "NewsletterDelivery"("reportNextCheckAt","reportCheckCount");
INSERT INTO "SmsDeliveryPollLease" ("id","nextPollAt") VALUES ('marketing-dlr','1970-01-01T00:00:00.000');
