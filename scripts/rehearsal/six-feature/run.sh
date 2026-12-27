#!/usr/bin/env bash
set -euo pipefail
umask 077

node scripts/rehearsal/six-feature/scope.mjs
base=38a27bbdb6b31edf2565f9c98ad9a2b2dae68769
test "$(git -C .six-feature-base rev-parse HEAD)" = "$base"
head=$(git rev-parse HEAD)
work=$(mktemp -d "$RUNNER_TEMP/six-feature.XXXXXX")
suffix=$(basename "$work" | cut -d. -f2)
postgres="six-feature-pg-$suffix"
redis="six-feature-redis-$suffix"
runner="six-feature-node-$suffix"
pg_image=postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2
redis_image=redis:7-alpine@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99
node_image="six-feature-local:$head"
cleanup() {
  docker rm -f "$runner" "$redis" "$postgres" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# Acquire dependencies before starting any fixture services. Runtime containers
# share only the PostgreSQL container's network-none namespace.
docker pull "$pg_image"
docker pull "$redis_image"
docker build -t "$node_image" - <<'DOCKERFILE'
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
DOCKERFILE

db_password=$(openssl rand -hex 32)
jwt_secret=$(openssl rand -hex 32)
hash_secret=$(openssl rand -hex 32)
storage_key=$(openssl rand -hex 32)
storage_secret=$(openssl rand -hex 32)
for value in "$db_password" "$jwt_secret" "$hash_secret" "$storage_key" "$storage_secret"; do
  printf '::add-mask::%s\n' "$value"
done
baseline_db=six_feature_upgrade_test
restored_db=six_feature_restored_test
docker run -d --name "$postgres" --network none \
  -e POSTGRES_USER=app_test -e "POSTGRES_PASSWORD=$db_password" -e "PGPASSWORD=$db_password" \
  -e "POSTGRES_DB=$baseline_db" -e 'POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale=C' -e TZ=UTC \
  "$pg_image" -c listen_addresses=127.0.0.1 >/dev/null
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$postgres")" = none
test -z "$(docker port "$postgres")"
docker run -d --name "$redis" --network "container:$postgres" \
  "$redis_image" redis-server --bind 127.0.0.1 --save '' --appendonly no >/dev/null
for _ in $(seq 1 30); do
  if docker exec "$postgres" pg_isready -h 127.0.0.1 -U app_test -d "$baseline_db" >/dev/null &&
     docker exec "$redis" redis-cli ping | grep -qx PONG; then
    break
  fi
  sleep 1
done

cat > "$work/runtime.env" <<RUNTIME
NODE_ENV=test
APP_ENVIRONMENT=test
CI=false
TZ=UTC
API_PORT=4000
ENABLE_SWAGGER=false
CORS_ORIGINS=http://127.0.0.1:4000
REDIS_URL=redis://127.0.0.1:6379
AUTH_JWT_ISSUER=six-feature-rehearsal
JWT_ACCESS_SECRET=$jwt_secret
AUTH_HASH_KEY_VERSION=1
AUTH_HASH_SECRET=$hash_secret
OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:9
OBJECT_STORAGE_ACCESS_KEY=$storage_key
OBJECT_STORAGE_SECRET_KEY=$storage_secret
OBJECT_STORAGE_BUCKET=six-feature-test
SMS_PROVIDER_MODE=disabled
PAYMENT_PROVIDER_MODE=disabled
NEWSLETTER_SMS_ENABLED=false
NEWSLETTER_WELCOME_SMS_ENABLED=false
SMS_IR_TEST_SEND_ENABLED=false
SMS_IR_SHIPMENT_TRACKING_ENABLED=false
SHIPPING_V2_DYNAMIC_ENABLED=false
SHIPPING_V2_NOTICE_EVIDENCE_ENABLED=false
DEFERRED_SHIPMENT_TRACKING_ENABLED=false
RUNTIME

db_url() { printf 'postgresql://app_test:%s@127.0.0.1:5432/%s?schema=public' "$db_password" "$1"; }
isolated_node() {
  local database=$1
  shift
  docker run --rm --name "$runner" --network "container:$postgres" \
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
    --env-file "$work/runtime.env" -e "DATABASE_URL=$(db_url "$database")" \
    -v "$PWD:$PWD" -w "$PWD/apps/api" "$node_image" "$@"
}
sql() {
  local db=$1
  shift
  docker exec -i "$postgres" psql -XqAt --set ON_ERROR_STOP=1 -h 127.0.0.1 -U app_test -d "$db" "$@"
}
ledger() {
  sql "$1" -c "SELECT migration_name || ':' || checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name"
}
snapshot() {
  sql "$1" < scripts/rehearsal/crm/legacy-rows.sql
  sql "$1" < scripts/rehearsal/six-feature/legacy-rows.sql
}
prisma() {
  local database=$1
  shift
  isolated_node "$database" node node_modules/prisma/build/index.js migrate "$@"
}

isolated_node "$baseline_db" node -e '
const interfaces = Object.values(require("node:os").networkInterfaces()).flat();
if (!interfaces.length || interfaces.some(address => !address.internal) ||
    process.env.PAYMENT_PROVIDER_MODE !== "disabled" || process.env.SMS_PROVIDER_MODE !== "disabled")
  throw new Error("Rehearsal runtime must use loopback and disabled providers.");
'
test "$(sql "$baseline_db" -c 'SHOW server_encoding')" = UTF8
ln -s "$PWD/apps/api/node_modules" .six-feature-base/apps/api/node_modules
prisma "$baseline_db" deploy --config "$PWD/.six-feature-base/apps/api/prisma.config.mjs"
ledger "$baseline_db" > "$work/base.ledger"
sql "$baseline_db" < scripts/rehearsal/crm/base-fixture.sql
sql "$baseline_db" < scripts/rehearsal/six-feature/legacy-order.sql
snapshot "$baseline_db" > "$work/base.rows"
test "$(wc -l < "$work/base.rows")" -eq 12

prisma "$baseline_db" deploy
prisma "$baseline_db" status
ledger "$baseline_db" > "$work/upgraded.ledger"
for migration in 20261227130300_loyalty_percentage_tier_caps 20261227133000_deferred_shipment_tracking 20261227180400_shipping_quote_notice_evidence; do
  checksum=$(sha256sum "apps/api/prisma/migrations/$migration/migration.sql")
  printf '%s:%s\n' "$migration" "${checksum%% *}"
done > "$work/additions"
LC_ALL=C sort "$work/base.ledger" "$work/additions" > "$work/expected.ledger"
cmp "$work/expected.ledger" "$work/upgraded.ledger"
snapshot "$baseline_db" > "$work/upgraded.rows"
cmp "$work/base.rows" "$work/upgraded.rows"

docker exec "$postgres" pg_dump -h 127.0.0.1 -U app_test -d "$baseline_db" -Fc --no-owner --no-acl > "$work/synthetic.dump"
sha256sum "$work/synthetic.dump" > "$work/synthetic.sha256"
sha256sum -c "$work/synthetic.sha256" >/dev/null
sql postgres -c "CREATE DATABASE $restored_db TEMPLATE template0"
docker exec -i "$postgres" pg_restore -h 127.0.0.1 -U app_test --dbname "$restored_db" \
  --exit-on-error --single-transaction --no-owner --no-acl < "$work/synthetic.dump"
prisma "$restored_db" status
ledger "$restored_db" > "$work/restored.ledger"
cmp "$work/upgraded.ledger" "$work/restored.ledger"
snapshot "$restored_db" > "$work/restored.rows"
cmp "$work/base.rows" "$work/restored.rows"

isolated_node "$restored_db" node ../../scripts/rehearsal/six-feature/smoke.mjs
isolated_node "$restored_db" node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts \
  src/modules/orders/checkout.integration-spec.ts src/modules/orders/order-command.integration-spec.ts \
  src/modules/orders/shipping-quote-evidence-persistence.integration-spec.ts \
  src/modules/payments/payment-initiation.integration-spec.ts src/modules/payments/payment-verification.integration-spec.ts \
  src/modules/notifications/newsletter.integration-spec.ts src/modules/inventory/inventory-cost-posting.integration-spec.ts
isolated_node "$restored_db" node node_modules/vitest/vitest.mjs run --maxWorkers=1 \
  src/modules/orders/shipping-financial-observation-report.service.spec.ts src/modules/orders/fulfillment-command.http.spec.ts
snapshot "$restored_db" > "$work/after-tests.rows"
cmp "$work/base.rows" "$work/after-tests.rows"

# Publish neither the disposable dump nor its fixture rows.
sql postgres -c "CREATE DATABASE loyalty_test TEMPLATE $restored_db"
isolated_node loyalty_test env LOYALTY_RESERVATION_DB_REHEARSAL=true \
  node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts \
  src/modules/loyalty/loyalty-redemption-persistence.integration-spec.ts

{
  printf '### Six-feature rehearsal passed\n\n- Candidate `%s`\n- Baseline `%s`\n' "$head" "$base"
  printf '%s\n' '- Three expected migrations, unchanged baseline ledger and 12 preserved synthetic rows.' \
    '- Custom-format backup restored into a fresh PostgreSQL database. API readiness and guarded route verified on the restored database.' \
    '- Checkout, payment, shipping notice, shipment, newsletter, inventory and loyalty suites passed on restored PostgreSQL.'
} >> "$GITHUB_STEP_SUMMARY"
