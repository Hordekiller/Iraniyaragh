#!/usr/bin/env bash
set -Eeuo pipefail
name="iy-support-chat-draft-smoke-$$"
docker image inspect postgres:17 >/dev/null
docker run --name "$name" --rm --pull=never --network none -e POSTGRES_HOST_AUTH_METHOD=trust -d postgres:17 >/dev/null
trap 'docker stop --time 2 "$name" >/dev/null 2>&1 || true' EXIT
for n in {1..20}; do docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
sql() { docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1 "$@"; }
sql <<'SQL'
CREATE TABLE "User" ("id" text PRIMARY KEY);
INSERT INTO "User" VALUES ('customer-a'), ('customer-b');
SQL
sql < apps/api/prisma/migrations/20261215110000_support_chat_draft/migration.sql
sql <<'SQL'
INSERT INTO "SupportConversation" ("id","ownerId") VALUES ('thread-a','customer-a'), ('thread-b','customer-b');
INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender")
VALUES ('a','thread-a','same-client-key','synthetic A','CUSTOMER'), ('b','thread-b','same-client-key','synthetic B','CUSTOMER'), ('c','thread-b','third-client-key','synthetic C','CUSTOMER');
INSERT INTO "SupportChatNotice" ("id","sourceMessageId","kind","state","operatorSenderId","operatorChatId","providerMessageId")
VALUES ('na','a','RECIPIENT','DELIVERED','123','456','500'), ('nb','b','RECIPIENT','DELIVERED','123','456','501');

DO $$
BEGIN
 IF (SELECT count(*) FROM "SupportChatMessage" AS m JOIN "SupportConversation" AS c ON c."id" = m."conversationId" WHERE c."ownerId" = 'customer-a') <> 1 THEN RAISE EXCEPTION 'wrong owner'; END IF;
 BEGIN
   INSERT INTO "SupportChatNotice" ("id","sourceMessageId","state") VALUES ('invalid','c','DELIVERED');
   RAISE EXCEPTION 'delivered without mapping';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO "SupportChatMessage" ("id","conversationId","content","sender") VALUES ('bad-op','thread-a','test','OPERATOR');
   RAISE EXCEPTION 'operator key missing';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;

BEGIN;
INSERT INTO "SupportChatProviderEvent" ("id","senderId","chatId","eventId") VALUES ('ev101','123','456','101') ON CONFLICT ("senderId","chatId","eventId") DO NOTHING;
INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender")
SELECT 'rb', m."conversationId", 'bale:123:456:101', 'reply to B first', 'OPERATOR'
FROM "SupportChatNotice" AS n JOIN "SupportChatMessage" AS m ON m."id" = n."sourceMessageId"
WHERE n."operatorSenderId" = '123' AND n."operatorChatId" = '456' AND n."providerMessageId" = '501';
COMMIT;
BEGIN;
INSERT INTO "SupportChatProviderEvent" ("id","senderId","chatId","eventId") VALUES ('ev100','123','456','100') ON CONFLICT ("senderId","chatId","eventId") DO NOTHING;
INSERT INTO "SupportChatMessage" ("id","conversationId","clientKey","content","sender")
SELECT 'ra', m."conversationId", 'bale:123:456:100', 'reply to A next', 'OPERATOR'
FROM "SupportChatNotice" AS n JOIN "SupportChatMessage" AS m ON m."id" = n."sourceMessageId"
WHERE n."operatorSenderId" = '123' AND n."operatorChatId" = '456' AND n."providerMessageId" = '500';
COMMIT;
INSERT INTO "SupportChatProviderEvent" ("id","senderId","chatId","eventId") VALUES ('replay','123','456','101') ON CONFLICT ("senderId","chatId","eventId") DO NOTHING;
BEGIN;
INSERT INTO "SupportChatProviderEvent" ("id","senderId","chatId","eventId") VALUES ('rollback','123','456','102');
ROLLBACK;
DO $$
BEGIN
 IF (SELECT count(*) FROM "SupportChatProviderEvent") <> 2 THEN RAISE EXCEPTION 'replay not deduplicated'; END IF;
 IF (SELECT "conversationId" FROM "SupportChatMessage" WHERE "id" = 'rb') IS DISTINCT FROM 'thread-b' THEN RAISE EXCEPTION 'B misrouted'; END IF;
 IF (SELECT "conversationId" FROM "SupportChatMessage" WHERE "id" = 'ra') IS DISTINCT FROM 'thread-a' THEN RAISE EXCEPTION 'A misrouted'; END IF;
END $$;
SQL
