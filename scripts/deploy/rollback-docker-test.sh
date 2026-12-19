#!/usr/bin/env bash
# Explicit Docker integration exercise. Use only cached fixture images.
set -Eeuo pipefail
project=iyrollback$RANDOM$$
root=$(mktemp -d)
mkdir -p "$root/scripts/deploy" "$root/infrastructure/docker"
cp scripts/deploy/{rollback,release-topology}.sh "$root/scripts/deploy/"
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
  postgres:
    image: alpine:latest
    command: ["sleep", "900"]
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
cat > "$dir/worker.yml" <<'YAML'
services:
  bale-support-worker:
    image: alpine:latest
    command: ["sleep", "900"]
YAML
compose up -d --pull never --wait --wait-timeout 30
compose -f "$dir/worker.yml" up -d --pull never --no-deps bale-support-worker
worker=$(compose -f "$dir/worker.yml" ps -q bale-support-worker)
db=$(compose ps -q postgres)
api=$(compose ps -q api)
# Validate signed-override parsing and live hash reconstruction without
# deploying a fixture digest or writing any .deployed marker.
mkdir "$dir/releases"
jq -n '{services: (["api","web","storefront"] | map({key:.,value:{image:("ghcr.io/hordekiller/iranyaragh/"+.+"@sha256:"+("1"*64))}}) | from_entries)}' > "$dir/releases/$new.yml"
scripts/deploy/release-topology.sh "$envfile" "$base" "$new" "$dir/releases/$new.yml" >/dev/null
echo "SUPPORT_CHAT_ENABLED=false" >> "$envfile"
sed -i 's/SUPPORT_CHAT_ENABLED: "true"/SUPPORT_CHAT_ENABLED: "false"/' "$base"
if scripts/deploy/release-topology.sh "$envfile" "$base" "$new" "$dir/releases/$new.yml" >/dev/null; then exit 1; fi
sed -i '/^SUPPORT_CHAT_ENABLED=/d' "$envfile"
git show "$new:infrastructure/docker/compose.staging.yml" > "$base"

[[ -n $worker && -n $db && -n $api ]]
# An extra same-project container must stop the operation before app changes.
extra=$(docker run -d --pull never --network none --label "com.docker.compose.project=$project" \
  --label com.docker.compose.service=unexpected alpine:latest sleep 900)
if scripts/deploy/rollback.sh "$old"; then exit 1; fi
[[ $(compose ps -q api) == "$api" ]]
docker rm -f "$extra" >/dev/null
scripts/deploy/rollback.sh "$old"
[[ $(compose ps -q api) != "$api" && $(compose ps -q postgres) == "$db" ]]
[[ $(compose -f "$dir/worker.yml" ps -q bale-support-worker) == "$worker" ]]
grep -qx "IMAGE_TAG=$old" "$envfile"
echo 'PASS: API replaced, integration settings retained, Bale and data container unchanged'
