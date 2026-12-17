-- Permit contact-bound messages without editing or exposing existing rows.
-- Older workers see the new format as reference-only. New workers no longer
-- consider the old unbound general marker eligible for text.
ALTER TABLE "SupportChatMessage"
  DROP CONSTRAINT "SupportChatMessage_bale_text_routing_policy",
  ADD CONSTRAINT "SupportChatMessage_bale_text_routing_policy"
    CHECK ("baleTextRoutingVersion" IS NULL OR ("sender" = 'CUSTOMER'
      AND ("baleTextRoutingVersion" = 'bale-support-routing-v1'
        OR "baleTextRoutingVersion" ~ '^bale-owner-v1:[0-9a-f]{64}$'
        OR "baleTextRoutingVersion" ~ '^bale-support-v2:[0-9a-f]{64}$'))) NOT VALID;

ALTER TABLE "SupportChatMessage" VALIDATE CONSTRAINT "SupportChatMessage_bale_text_routing_policy";
