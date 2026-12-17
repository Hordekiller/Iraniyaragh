-- Permit one temporary, separately scoped marker. No rows are edited or backfilled.
-- Existing workers only recognize the v1 general marker and send these notices generically.
ALTER TABLE "SupportChatMessage"
  DROP CONSTRAINT "SupportChatMessage_bale_text_routing_policy",
  ADD CONSTRAINT "SupportChatMessage_bale_text_routing_policy"
    CHECK ("baleTextRoutingVersion" IS NULL OR ("sender" = 'CUSTOMER'
      AND ("baleTextRoutingVersion" = 'bale-support-routing-v1'
        OR "baleTextRoutingVersion" ~ '^bale-owner-v1:[0-9a-f]{64}$'))) NOT VALID;

ALTER TABLE "SupportChatMessage" VALIDATE CONSTRAINT "SupportChatMessage_bale_text_routing_policy";

-- One checkout per bound window; an incomplete owner canary cannot be resumed
-- by general forwarding or after reconfiguring to a different window.
ALTER TABLE "BalePaidOrderDelivery" ADD COLUMN "ownerTestScope" TEXT;
CREATE UNIQUE INDEX "BalePaidOrderDelivery_ownerTestScope_key" ON "BalePaidOrderDelivery" ("ownerTestScope");
