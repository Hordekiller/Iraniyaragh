#!/usr/bin/env bash
# Explicit Docker integration exercise. Use only cached fixture images.
set -Eeuo pipefail
project=iyrollback$RANDOM$$
root=$(mktemp -d)
mkdir -p "$root/scripts/deploy" "$root/infrastructure/docker"
cp infrastructure/docker/compose.bale-{panel,production}.yml "$root/infrastructure/docker/"
cp scripts/deploy/{rollback,release-topology,panel-topology,panel-inputs}.sh "$root/scripts/deploy/"
cd "$root"
unset COMPOSE_PROJECT_NAME COMPOSE_PROFILES RELEASE_OVERRIDE ENV_FILE IMAGE_TAG PROTECTED_CONTINUITY
export COMPOSE_REMOVE_ORPHANS=false
dir=$root/infrastructure/docker
base=$dir/compose.staging.yml
envfile=$dir/.env.staging
compose() { docker compose --env-file "$envfile" -f "$base" "$@"; }
cleanup() {
  docker ps -aq --filter "label=com.docker.compose.project=$project" | xargs -r docker rm -f >/dev/null
  docker network rm "${project}_default" >/dev/null 2>&1 || true
  docker image rm "local/$project/iranyaragh/api:${new:-unset}" >/dev/null 2>&1 || true
  rm -rf "$root"
}
trap cleanup EXIT
git init -q
git config user.name 'Local rehearsal'
git config user.email 'rehearsal@example.invalid'
cat > "$base" <<'YAML'
networks:
  default:
    internal: true
services:
  migrate:
    image: alpine:latest
    command: ["true"]
  postgres:
    image: alpine:latest
    command: ["sleep", "900"]
    healthcheck:
      test: ["CMD", "true"]
      interval: 1s
YAML
for service in api web storefront; do
  cat >> "$base" <<YAML
  $service:
    image: alpine:latest
    pull_policy: never
    entrypoint: ["sleep", "900"]
    environment:
      IMAGE_TAG: \${IMAGE_TAG}
      SUPPORT_CHAT_ENABLED: "true"
      SUPPORT_CHAT_BALE_OWNER_TEST_USER_ID: "fixture=only"
    healthcheck:
      test: ["CMD", "true"]
      interval: 1s
      timeout: 2s
YAML
done
git add .
git commit -qm baseline
old=$(git rev-parse HEAD)
sed -i '/^  api:/,$s/image: alpine:latest/image: nginx:1.27-alpine/' "$base"
git commit -qam candidate
new=$(git rev-parse HEAD)
printf 'COMPOSE_PROJECT_NAME=%s\nIMAGE_TAG=%s\n' "$project" "$new" > "$envfile"
# Use the tracked, separate overlay files. Supply only generated fixture
# paths and flags to Compose. The worker runs sleep, never a poller.
umask 077
echo '{}' > "$root/panel.json"
echo '{}' > "$root/inert.json"
export IMAGE_REGISTRY="local/$project"
export SUPPORT_CHAT_ENABLED=true SUPPORT_CHAT_CONTACT_REQUIRED=true
export SUPPORT_CHAT_BALE_OPERATOR_COORDINATION=true SUPPORT_CHAT_BALE_OUTBOX_ENABLED=true
export SUPPORT_CHAT_BALE_PANEL_ENABLED=true SUPPORT_CHAT_BALE_PANEL_CUTOVER=2025-01-01T00:00:00.000Z
export SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE="$root/panel.json" SUPPORT_CHAT_PROD_SECRET_HOST_FILE="$root/inert.json"
docker image tag alpine:latest "$IMAGE_REGISTRY/iranyaragh/api:$new"
compose -f "$dir/compose.bale-panel.yml" up -d --pull never --wait --wait-timeout 30 postgres web storefront api
compose -f "$dir/compose.bale-production.yml" --profile bale-production run --no-deps --pull never -d bale-support-worker sleep 900
worker_id() { docker ps -q --filter "label=com.docker.compose.project=$project" --filter label=com.docker.compose.service=bale-support-worker; }
worker=$(worker_id)
db=$(compose ps -q postgres)
api=$(compose ps -q api)
# Prove the reviewed input loader on a disposable UID 1000 fixture.
source scripts/deploy/panel-inputs.sh
proof=$(printf '%s\n' "$root/panel.json" true 2025-01-01T00:00:00.000Z | sha256sum)
fixture_bind() {
  bind_role "$api" /run/bale-panel/panel.json SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE "$1" \
    SUPPORT_CHAT_BALE_PANEL_ENABLED SUPPORT_CHAT_BALE_PANEL_CUTOVER
}
(
  unset SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE SUPPORT_CHAT_BALE_PANEL_ENABLED SUPPORT_CHAT_BALE_PANEL_CUTOVER
  if fixture_bind "$(printf '%064d' 0)"; then exit 1; fi
  if (SUPPORT_CHAT_BALE_PANEL_ENABLED=false; fixture_bind "${proof%% *}"); then exit 1; fi
  fixture_bind "${proof%% *}"
  [[ $SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE == "$root/panel.json" && $SUPPORT_CHAT_BALE_PANEL_ENABLED == true ]]
)
# Validate signed-override parsing and live hash reconstruction without
# deploying a fixture digest or writing any .deployed marker.
mkdir "$dir/releases"
jq -n '{services: (["api","web","storefront"] | map({key:.,value:{image:("ghcr.io/hordekiller/iranyaragh/"+.+"@sha256:"+("1"*64))}}) | from_entries) + {migrate:{image:("ghcr.io/hordekiller/iranyaragh/api-migrate@sha256:"+("1"*64))}}}' > "$dir/releases/$new.yml"
scripts/deploy/release-topology.sh "$envfile" "$base" "$new" "$dir/releases/$new.yml" >/dev/null
if SUPPORT_CHAT_BALE_PANEL_ENABLED=false scripts/deploy/release-topology.sh "$envfile" "$base" "$new" "$dir/releases/$new.yml" >/dev/null; then exit 1; fi
if SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE="$root/inert.json" scripts/deploy/panel-topology.sh "$envfile" "$new" >/dev/null; then exit 1; fi
[[ -n $worker && -n $db && -n $api ]]
# An extra same-project container must stop the operation before app changes.
extra=$(docker run -d --pull never --network none --label "com.docker.compose.project=$project" \
  --label com.docker.compose.service=unexpected alpine:latest sleep 900)
if scripts/deploy/rollback.sh "$old"; then exit 1; fi
[[ $(compose ps -q api) == "$api" ]]
docker rm -f "$extra" >/dev/null
scripts/deploy/rollback.sh "$old"
[[ $(compose ps -q api) != "$api" && $(compose ps -q postgres) == "$db" ]]
[[ $(worker_id) == "$worker" ]]
grep -qx "IMAGE_TAG=$old" "$envfile"
echo 'PASS: API replaced, integration settings retained, Bale and data container unchanged'
