-- Optional Mini App contact provenance, independent of external Bale text routing.
-- Historical messages remain untagged and cannot be adopted by a new scope.
ALTER TABLE "SupportChatMessage"
  ADD COLUMN "balePanelContactGeneration" VARCHAR(64),
  ADD CONSTRAINT "SupportChatMessage_bale_panel_contact_generation_check"
    CHECK ("balePanelContactGeneration" IS NULL OR
      ("balePanelContactGeneration" ~ '^[0-9a-f]{64}$' AND (
        "sender" = 'CUSTOMER' OR ("sender" = 'OPERATOR' AND "clientKey" IS NOT NULL AND "clientKey" LIKE 'operator:panel:v1:%')
      ))) NOT VALID;
ALTER TABLE "SupportChatMessage" VALIDATE CONSTRAINT "SupportChatMessage_bale_panel_contact_generation_check";

CREATE INDEX "SupportChatMessage_panel_scope_created_idx"
  ON "SupportChatMessage" ("conversationId", "balePanelContactGeneration", "createdAt", "id");
