#!/usr/bin/env bash
set -euo pipefail
umask 077

[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == Hordekiller/Iraniyaragh && ${GITHUB_EVENT_NAME:-} == pull_request ]]
base=c7d3978ce8d94eb9f3ebabae13ae8f025161c3ce
head=$(git rev-parse HEAD)
test "$(git -C .audit-remediations-base rev-parse HEAD)" = "$base"
node -e '
const pr = require(process.env.GITHUB_EVENT_PATH).pull_request;
const repo = "Hordekiller/Iraniyaragh";
const [base, head] = process.argv.slice(1);
if (pr?.number !== 746 || pr.head?.repo?.full_name !== repo || pr?.base?.repo?.full_name !== repo ||
    pr.head.ref !== "codex/705-confirmed-fixes" || pr.base.ref !== "main" ||
    pr.base.sha !== base || pr.head.sha !== head || process.env.EXPECTED_HEAD !== head) {
  throw new Error("Rehearsal requires the approved same-repository candidate and baseline");
}' "$base" "$head"

work=$(mktemp -d "$RUNNER_TEMP/audit-remediations.XXXXXX")
postgres="audit-pg-${work##*.}"
runner="audit-node-${work##*.}"
pg_image=postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2
node_image="audit-local:$head"
cleanup() {
  docker rm -f "$runner" "$postgres" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# Fetch tooling before starting the loopback-only fixture namespace.
docker pull "$pg_image"
docker build -t "$node_image" - <<'DOCKERFILE'
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
DOCKERFILE
password=$(openssl rand -hex 32)
printf '::add-mask::%s\n' "$password"
upgrade_db=audit_upgrade_test
restored_db=audit_restored_test
docker run -d --name "$postgres" --network none \
  -e POSTGRES_USER=app_test -e "POSTGRES_PASSWORD=$password" -e "PGPASSWORD=$password" \
  -e "POSTGRES_DB=$upgrade_db" -e 'POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale=C' \
  "$pg_image" -c listen_addresses=127.0.0.1 -c timezone=Asia/Tehran >/dev/null
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$postgres")" = none
test -z "$(docker port "$postgres")"
pg() { docker exec -i "$postgres" "$@"; }
for _ in $(seq 1 30); do
  if pg pg_isready -h 127.0.0.1 -U app_test -d "$upgrade_db" >/dev/null; then break; fi
  sleep 1
done
pg pg_isready -h 127.0.0.1 -U app_test -d "$upgrade_db"

isolated() {
  local database=$1
  shift
  docker run --rm --name "$runner" --network "container:$postgres" \
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
    -e "DATABASE_URL=postgresql://app_test:$password@127.0.0.1:5432/$database?schema=public" \
    -e NODE_ENV=test -e APP_ENVIRONMENT=test -e CI=false -e TZ=UTC \
    -e SMS_PROVIDER_MODE=disabled -e PAYMENT_PROVIDER_MODE=disabled \
    -e NEWSLETTER_SMS_ENABLED=false -e NEWSLETTER_REVIEW_INVITATIONS_ENABLED=false \
    -e SUPPORT_CHAT_IMAGE_ENABLED=false -e SUPPORT_CHAT_BALE_OUTBOX_ENABLED=false \
    -v "$PWD:$PWD" -w "$PWD/apps/api" "$node_image" "$@"
}
sql() {
  local database=$1
  shift
  pg psql -XqAt --set ON_ERROR_STOP=1 -h 127.0.0.1 -U app_test -d "$database" "$@"
}
prisma() {
  local database=$1
  shift
  isolated "$database" node node_modules/prisma/build/index.js migrate "$@"
}
ledger() {
  sql "$1" -c 'SELECT migration_name || '"'"':'"'"' || checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name'
}

isolated "$upgrade_db" node -e '
const interfaces = Object.values(require("node:os").networkInterfaces()).flat();
if (!interfaces.length || interfaces.some(address => !address.internal) ||
    process.env.SMS_PROVIDER_MODE !== "disabled" || process.env.PAYMENT_PROVIDER_MODE !== "disabled" ||
    process.env.NEWSLETTER_REVIEW_INVITATIONS_ENABLED !== "false" ||
    process.env.SUPPORT_CHAT_BALE_OUTBOX_ENABLED !== "false") throw new Error("Fixture isolation failed");
'
ln -s "$PWD/apps/api/node_modules" .audit-remediations-base/apps/api/node_modules
prisma "$upgrade_db" deploy --config "$PWD/.audit-remediations-base/apps/api/prisma.config.mjs"
ledger "$upgrade_db" > "$work/base.ledger"
sql "$upgrade_db" < scripts/rehearsal/crm/base-fixture.sql
sql "$upgrade_db" < scripts/rehearsal/crm/legacy-rows.sql > "$work/base.rows"
test "$(wc -l < "$work/base.rows")" -eq 9
prisma "$upgrade_db" deploy
prisma "$upgrade_db" status
ledger "$upgrade_db" > "$work/upgraded.ledger"
for migration in 20261227193000_review_invitation_consent 20261227193100_support_chat_private_images; do
  checksum=$(sha256sum "apps/api/prisma/migrations/$migration/migration.sql")
  printf '%s:%s\n' "$migration" "${checksum%% *}"
done > "$work/additions"
LC_ALL=C sort "$work/base.ledger" "$work/additions" > "$work/expected.ledger"
cmp "$work/expected.ledger" "$work/upgraded.ledger"
sql "$upgrade_db" < scripts/rehearsal/crm/legacy-rows.sql > "$work/upgraded.rows"
cmp "$work/base.rows" "$work/upgraded.rows"

pg pg_dump -h 127.0.0.1 -U app_test -d "$upgrade_db" -Fc --no-owner --no-acl > "$work/synthetic.dump"
sha256sum "$work/synthetic.dump" > "$work/synthetic.sha256"
sha256sum -c "$work/synthetic.sha256" >/dev/null
sql postgres -c "CREATE DATABASE $restored_db TEMPLATE template0"
pg pg_restore -h 127.0.0.1 -U app_test -d "$restored_db" --exit-on-error --single-transaction --no-owner --no-acl < "$work/synthetic.dump"
prisma "$restored_db" status
ledger "$restored_db" > "$work/restored.ledger"
cmp "$work/upgraded.ledger" "$work/restored.ledger"
sql "$restored_db" < scripts/rehearsal/crm/legacy-rows.sql > "$work/restored.rows"
cmp "$work/base.rows" "$work/restored.rows"

isolated "$restored_db" node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts \
  src/modules/notifications/review-invitation.integration-spec.ts \
  src/modules/notifications/newsletter.integration-spec.ts \
  src/modules/support-chat/support-chat-images.integration-spec.ts \
  src/modules/catalog/catalog.integration-spec.ts
sql "$restored_db" < scripts/rehearsal/crm/legacy-rows.sql > "$work/after-tests.rows"
cmp "$work/base.rows" "$work/after-tests.rows"
printf 'Rehearsed `%s` over `%s` with two exact migrations and preserved synthetic rows.\n' "$head" "$base" >> "$GITHUB_STEP_SUMMARY"
