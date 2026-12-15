CREATE TABLE "SupportConversation" (
  "id" TEXT PRIMARY KEY,
  "ownerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SupportConversation_ownerId_key" ON "SupportConversation"("ownerId");

CREATE TABLE "SupportChatMessage" (
  "id" TEXT PRIMARY KEY,
  "conversationId" TEXT NOT NULL REFERENCES "SupportConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "clientKey" TEXT,
  "content" TEXT NOT NULL,
  "sender" TEXT NOT NULL,
  "baleTextConsent" TEXT,
  CHECK ("baleTextConsent" IS NULL OR ("sender" = 'CUSTOMER' AND "baleTextConsent" = 'bale-message-v2-two-operators')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("sender" = 'CUSTOMER' AND "clientKey" IS NOT NULL) OR ("sender" = 'OPERATOR' AND "clientKey" IS NOT NULL AND "clientKey" ~ '^(operator|bale):')),
  CHECK (char_length(btrim("content")) BETWEEN 1 AND 2000)
);
CREATE UNIQUE INDEX "SupportChatMessage_conversationId_clientKey_key" ON "SupportChatMessage"("conversationId", "clientKey");
CREATE INDEX "SupportChatMessage_conversationId_createdAt_id_idx" ON "SupportChatMessage"("conversationId", "createdAt", "id");

CREATE TABLE "SupportChatNotice" (
  "id" TEXT PRIMARY KEY,
  "sourceMessageId" TEXT NOT NULL REFERENCES "SupportChatMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "state" TEXT NOT NULL DEFAULT 'READY',
  "kind" TEXT NOT NULL DEFAULT 'ROOT',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "leaseId" TEXT,
  "operatorSenderId" TEXT,
  "operatorChatId" TEXT,
  "providerMessageId" TEXT,
  CHECK ("state" <> 'DELIVERED' OR ("operatorSenderId" IS NOT NULL AND "operatorChatId" IS NOT NULL AND "providerMessageId" IS NOT NULL)),
  CHECK (("kind" = 'ROOT' AND "state" IN ('READY', 'EXPANDED') AND "operatorSenderId" IS NULL AND "operatorChatId" IS NULL)
    OR ("kind" = 'RECIPIENT' AND "state" IN ('READY', 'IN_FLIGHT', 'DELIVERED', 'UNCERTAIN')
      AND "operatorSenderId" IS NOT NULL AND "operatorChatId" IS NOT NULL))
);
CREATE UNIQUE INDEX "SupportChatNotice_one_root_per_source_key"
ON "SupportChatNotice"("sourceMessageId") WHERE "kind" = 'ROOT';
CREATE UNIQUE INDEX "SupportChatNotice_sourceMessageId_operatorSenderId_operator_key"
ON "SupportChatNotice"("sourceMessageId", "operatorSenderId", "operatorChatId");
CREATE INDEX "SupportChatNotice_state_createdAt_idx" ON "SupportChatNotice"("state", "createdAt");


CREATE UNIQUE INDEX "SupportChatNotice_operatorSenderId_operatorChatId_providerM_key"
ON "SupportChatNotice"("operatorSenderId", "operatorChatId", "providerMessageId");

CREATE TABLE "SupportChatProviderEvent" (
  "id" TEXT PRIMARY KEY,
  "senderId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SupportChatProviderEvent_senderId_chatId_eventId_key"
ON "SupportChatProviderEvent"("senderId", "chatId", "eventId");

CREATE TABLE "SupportChatBaleCursor" (
  "botId" TEXT PRIMARY KEY,
  "nextOffset" BIGINT NOT NULL CHECK ("nextOffset" >= 0),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "SupportChatBaleDeferred" (
  "botId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "noticeId" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1 CHECK ("attempts" BETWEEN 1 AND 3),
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "quarantinedAt" TIMESTAMP(3),
  PRIMARY KEY ("botId", "eventId"),
  CHECK ("quarantinedAt" IS NULL OR "resolvedAt" IS NULL)
);
