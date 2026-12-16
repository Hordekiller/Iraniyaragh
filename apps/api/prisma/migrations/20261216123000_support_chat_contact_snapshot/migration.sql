ALTER TABLE "SupportConversation"
  ADD COLUMN "contactName" VARCHAR(100),
  ADD COLUMN "contactMobile" VARCHAR(13),
  ADD CONSTRAINT "SupportConversation_contact_snapshot_pair"
    CHECK (("contactName" IS NULL) = ("contactMobile" IS NULL));

-- Record service routing policy, not customer consent. Existing rows remain null.
ALTER TABLE "SupportChatMessage"
  ADD COLUMN "baleTextRoutingVersion" TEXT,
  ADD CONSTRAINT "SupportChatMessage_bale_text_routing_policy"
    CHECK ("baleTextRoutingVersion" IS NULL OR ("sender" = 'CUSTOMER'
      AND "baleTextRoutingVersion" = 'bale-support-routing-v1'));
