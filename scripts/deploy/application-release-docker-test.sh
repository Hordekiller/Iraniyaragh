#!/usr/bin/env bash
# Requires locally cached alpine:latest and nginx:1.27-alpine. All aliases,
# containers and the internal-only network belong to this disposable project.
set -Eeuo pipefail
root=$(mktemp -d)
project=iyforward$RANDOM$$
dbref="local/$project/data:legacy"
appref="local/$project/app:next"
unset COMPOSE_PROJECT_NAME COMPOSE_PROFILES
export COMPOSE_REMOVE_ORPHANS=false
cleanup() {
  docker ps -aq --filter "label=com.docker.compose.project=$project" | xargs -r docker rm -f >/dev/null
  docker network rm "${project}_default" >/dev/null 2>&1 || true
  docker image rm "$dbref" "$appref" >/dev/null 2>&1 || true
  rm -rf "$root"
}
trap cleanup EXIT
docker image tag alpine:latest "$dbref"
docker image tag nginx:1.27-alpine "$appref"
echo "COMPOSE_PROJECT_NAME=$project" > "$root/env"
echo 'services: {}' > "$root/fixture.yml"
cat > "$root/base.yml" <<YAML
networks:
  default:
    internal: true
x-data: &data
  image: $dbref
  command: ["sleep", "900"]
  healthcheck: {test: ["CMD", "true"], interval: 1s}
x-job: &job
  image: $appref
  depends_on: [postgres, redis, object-store, malware-scanner]
  entrypoint: ["true"]
x-app: &app
  <<: *job
  entrypoint: ["sleep", "900"]
  healthcheck: {test: ["CMD", "true"], interval: 1s}
services:
  postgres: *data
  redis: *data
  object-store: *data
  malware-scanner: *data
  migrate: *job
  media-bucket: *job
  api: *app
  admin: *app
  web: *app
  storefront: *app
  media-worker: *app
  pdf-render-worker: *app
YAML
compose() { docker compose --env-file "$root/env" -f "$root/base.yml" "$@"; }
protected=(postgres redis object-store malware-scanner)
compose up -d --pull never --wait --wait-timeout 30 "${protected[@]}"
docker run -d --network "${project}_default" --pull never --label "com.docker.compose.project=$project" \
  --label com.docker.compose.service=bale-support-worker alpine:latest sleep 900 >/dev/null
snapshot() {
  local service id
  for service in "${protected[@]}" bale-support-worker; do
    id=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service")
    docker inspect -f '{{.Id}} {{.Image}} {{.State.StartedAt}} {{.RestartCount}}' "$id"
  done
}
baseline=$(snapshot)
for mode in missing changed; do
  if [[ $mode == missing ]]; then
    docker image rm "$dbref" >/dev/null
  else
    docker image tag "$appref" "$dbref"
  fi
  for phase in pull migrate start; do
    scripts/deploy/application-release.sh "$phase" "$root/env" "$root/base.yml" "$(git rev-parse HEAD)" "$root/fixture.yml"
    [[ $(snapshot) == "$baseline" ]]
    if [[ $mode == missing ]]; then
      if docker image inspect "$dbref" >/dev/null 2>&1; then exit 1; fi
    else
      [[ $(docker image inspect -f '{{.Id}}' "$dbref") == "$(docker image inspect -f '{{.Id}}' "$appref")" ]]
    fi
  done
  for service in api admin web storefront media-worker pdf-render-worker; do
    [[ -n $(compose ps -q "$service") ]]
  done
  echo "PASS: protected IDs, starts, images and restart counts unchanged with $mode tag"
done
source scripts/deploy/backup-image.sh
identity=$(backup_identity)
[[ ${identity#* } == "$(docker inspect -f '{{.Image}}' "$(compose ps -q api)")" ]]
[[ $(compose config --images api | wc -l) -gt 1 ]]
backup_api "${identity#* }" --entrypoint /bin/sh api -ec 'test -x /bin/sh'
docker image tag alpine:latest "$appref"
if backup_identity >/dev/null; then echo 'Accepted drifted API tag' >&2; exit 1; fi
docker image tag nginx:1.27-alpine "$appref"
[[ $(backup_identity) == "$identity" && $(snapshot) == "$baseline" ]]
echo "PASS: selected healthy API only, rejected tag drift"
