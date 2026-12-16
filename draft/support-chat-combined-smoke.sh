#!/usr/bin/env bash
set -Eeuo pipefail
name="iy-support-chat-combined-$$"
socket=$(mktemp -d /tmp/iy-support-chat-test.XXXXXX)
clean() {
  docker stop --time 2 "$name" >/dev/null 2>&1 || true
  rmdir "$socket" 2>/dev/null || true
}
trap clean EXIT
chmod 0777 "$socket"
docker image inspect postgres:17 >/dev/null
docker run --name "$name" --rm --pull=never --network none \
  --mount "type=bind,source=$socket,target=/var/run/postgresql" \
  -e POSTGRES_DB=iy_support_disposable -e POSTGRES_HOST_AUTH_METHOD=trust -d postgres:17 >/dev/null
for n in {1..20}; do docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
sql() { docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d iy_support_disposable -v ON_ERROR_STOP=1 "$@"; }
sql <<'SQL'
CREATE TABLE "User" ("id" text PRIMARY KEY);
INSERT INTO "User" VALUES ('customer-a'), ('customer-b');
SQL
sql < apps/api/prisma/migrations/20261215110000_support_chat_draft/migration.sql
SUPPORT_CHAT_DISPOSABLE_SOCKET="$socket"; export SUPPORT_CHAT_DISPOSABLE_SOCKET
encoded=$(node -p "encodeURIComponent(process.env.SUPPORT_CHAT_DISPOSABLE_SOCKET)")
export DATABASE_URL="postgresql://postgres@localhost:5432/iy_support_disposable?host=$encoded"
cd apps/api
NODE_ENV=test pnpm exec vitest run --config ../../draft/support-chat-vitest.config.mjs
