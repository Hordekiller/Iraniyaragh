#!/usr/bin/env bash
# Explicitly local, disposable test. No production, network database, Bale or gateway.
set -Eeuo pipefail
test "$#" = 0 && test "${NODE_ENV:-}" != production || { echo 'Local fixture takes no arguments and cannot run in production.' >&2; exit 64; }
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
api="$here/apps/api"
test -x "$api/node_modules/.bin/vitest" && test -x "$api/node_modules/.bin/prisma"
pg="$(find /usr/lib/postgresql -type f -path '*/bin/initdb' -print | sort -V | tail -1)"
pg="${pg%/initdb}"
test -n "$pg" && test -x "$pg/initdb" && test -x "$pg/pg_ctl"
umask 077
socket="$(mktemp -d /tmp/iy-support-chat-test.XXXXXX)"
config=""
cleanup() {
  "$pg/pg_ctl" -D "$socket/db" -m fast stop >/dev/null 2>&1 || true
  if test -n "$config"; then unlink -- "$config"; fi
  if test -O "$socket"; then rm -r -- "$socket"; fi
}
trap cleanup EXIT
mkdir "$socket/home"
env -i HOME="$socket/home" PATH="$PATH" "$pg/initdb" -D "$socket/db" --username=postgres \
  --auth-local=trust --auth-host=reject --no-locale >"$socket/init.log" 2>&1
env -i HOME="$socket/home" PATH="$PATH" "$pg/pg_ctl" -D "$socket/db" -l "$socket/server.log" -w \
  -o "-c listen_addresses= -c unix_socket_directories=$socket -c unix_socket_permissions=0700 -c timezone=Asia/Tehran" start
env -i HOME="$socket/home" PATH="$PATH" "$pg/createdb" -h "$socket" -U postgres iy_support_disposable
test -S "$socket/.s.PGSQL.5432"
uri="postgresql://postgres@localhost:5432/iy_support_disposable?host=$(node -p 'encodeURIComponent(process.argv[1])' "$socket")"
config="$(mktemp -p "$api" .owner-window-smoke.XXXXXX.mjs)"
cat >"$config" <<'VITEST'
export default { test: {
  include: ['src/testing/support-chat/support-chat-owner-window.disposable.test.ts','src/modules/support-chat/**/*.spec.ts'],
  fileParallelism: false, testTimeout: 45_000,
} };
VITEST
cd "$api"
env -i HOME="$socket/home" PATH="$PATH" CI=true DO_NOT_TRACK=1 CHECKPOINT_DISABLE=1 \
  PRISMA_HIDE_UPDATE_MESSAGE=true NODE_ENV=test DATABASE_URL="$uri" \
  ./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma >"$socket/migrate.log" 2>&1 || {
    tail -18 "$socket/migrate.log"
    exit 1
  }
grep -E 'migrations found|All migrations have been successfully applied' "$socket/migrate.log"
# Existing permissions tests need their requested 0644 mode to stay visible;
# the fixture's PostgreSQL and home directories were already created private.
umask 022
env -i HOME="$socket/home" PATH="$PATH" CI=true DO_NOT_TRACK=1 NODE_ENV=test \
  DATABASE_URL="$uri" SUPPORT_CHAT_DISPOSABLE_SOCKET="$socket" \
  ./node_modules/.bin/vitest run --config "$config" --maxWorkers=1
