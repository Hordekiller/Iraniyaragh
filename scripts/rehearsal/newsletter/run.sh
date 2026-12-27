#!/usr/bin/env bash
set -euo pipefail
umask 077
# Deliberately restricted to the review candidate on an ephemeral hosted runner.
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == Hordekiller/Iraniyaragh &&
   ${GITHUB_EVENT_NAME:-} == pull_request ]]
node -e '
const e=require(process.env.GITHUB_EVENT_PATH).pull_request;
const repo="Hordekiller/Iraniyaragh";
if(e.number!==745||e.head?.repo?.full_name!==repo||e.base?.repo?.full_name!==repo||
 e.head.ref!=="fix/newsletter-commissioning-boundaries"||e.base.ref!=="main"||
 e.base.sha!=="7b352cc284db4d8947d59504686afa5d6457c8b6"||e.head.sha!==process.env.EXPECTED_HEAD)
 throw new Error("Unapproved rehearsal event");'
head=$(git rev-parse HEAD)
[[ "$head" =~ ^[0-9a-f]{40}$ && "$head" == "$EXPECTED_HEAD" ]]
work=$(mktemp -d "$RUNNER_TEMP/newsletter-rehearsal.XXXXXX")
suffix=${work##*.}
postgres="newsletter-pg-$suffix"
runner="newsletter-node-$suffix"
node_image="newsletter-local:$head"
pg_image=postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2
cleanup() {
  docker rm -f "$runner" "$postgres" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
# Acquire images before starting the network-none namespace. Never mount host
# credentials, Docker socket, production env files or public network interfaces.
docker pull "$pg_image"
docker build -t "$node_image" - <<'DOCKERFILE'
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
DOCKERFILE
password=$(openssl rand -hex 32)
printf '::add-mask::%s\n' "$password"
database=newsletter_commissioning_test
docker run -d --name "$postgres" --network none \
  -e "POSTGRES_PASSWORD=$password" -e "PGPASSWORD=$password" -e POSTGRES_USER=app_test \
  -e "POSTGRES_DB=$database" -e 'POSTGRES_INITDB_ARGS=--encoding=UTF8 --locale=C' -e TZ=Asia/Tehran \
  "$pg_image" -c listen_addresses=127.0.0.1 -c timezone=Asia/Tehran >/dev/null
test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$postgres")" = none
test -z "$(docker port "$postgres")"
for _ in $(seq 1 30); do
  if docker exec "$postgres" pg_isready -U app_test -h 127.0.0.1 -d "$database" >/dev/null; then break; fi
  sleep 1
done
docker exec "$postgres" pg_isready -U app_test -h 127.0.0.1 -d "$database"
url="postgresql://app_test:$password@127.0.0.1:5432/$database?schema=public"
isolated() {
  docker run --rm --name "$runner" --network "container:$postgres" \
    --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
    -e "DATABASE_URL=$url" -e NODE_ENV=test -e APP_ENVIRONMENT=test -e CI=false -e TZ=UTC \
    -e SMS_PROVIDER_MODE=disabled -e PAYMENT_PROVIDER_MODE=disabled \
    -e NEWSLETTER_SMS_ENABLED=false -e NEWSLETTER_SMS_CAMPAIGNS_ENABLED=false \
    -e NEWSLETTER_SMS_AUTOMATIC_ALERTS_ENABLED=false -e NEWSLETTER_WELCOME_SMS_ENABLED=false \
    -e SMS_IR_TEST_SEND_ENABLED=false -e SMS_IR_ORDER_STATUS_ENABLED=false \
    -v "$PWD:$PWD" -w "$PWD/apps/api" "$node_image" "$@"
}
isolated node -e 'const i=Object.values(require("node:os").networkInterfaces()).flat(); if(!i.length||i.some(x=>!x.internal)||process.env.SMS_PROVIDER_MODE!=="disabled"||process.env.NEWSLETTER_SMS_ENABLED!=="false")throw new Error("Runtime isolation failed");'
isolated node node_modules/prisma/build/index.js migrate deploy
isolated node node_modules/prisma/build/index.js migrate status
isolated node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/modules/notifications/newsletter.integration-spec.ts
isolated node node_modules/vitest/vitest.mjs run src/modules/notifications/newsletter-sms-guard.spec.ts src/modules/notifications/newsletter-delivery.service.spec.ts src/modules/notifications/inbox-campaigns.service.spec.ts
