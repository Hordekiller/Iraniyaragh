CREATE TABLE "SupportChatBaleOperatorStatus" (
  "sourceMessageId" TEXT PRIMARY KEY REFERENCES "SupportChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "replyMessageId" TEXT NOT NULL UNIQUE REFERENCES "SupportChatMessage"("id")
    ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  "recipientSenderId" TEXT NOT NULL CHECK ("recipientSenderId" ~ '^[1-9][0-9]{0,15}$'),
  "recipientChatId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'READY' CHECK ("state" IN ('READY', 'IN_FLIGHT', 'DELIVERED', 'UNCERTAIN', 'EXPIRED')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "leaseId" TEXT,
  CHECK ("recipientChatId" ~ '^[1-9][0-9]{0,15}$')
);
CREATE INDEX "SupportChatBaleOperatorStatus_state_createdAt_idx"
  ON "SupportChatBaleOperatorStatus"("state", "createdAt");
