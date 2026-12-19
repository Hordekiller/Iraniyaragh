#!/usr/bin/env bash
# Explicit local Docker integration test. No host mounts, published ports or external network.
set -Eeuo pipefail
project=iytest$RANDOM$$
root=$(mktemp -d)
src=$PWD/scripts/deploy
cd "$root"
mkdir -p scripts/deploy infrastructure/docker
cp "$src"/{legacy-recovery,panel-topology,panel-inputs}.sh scripts/deploy/
dir=infrastructure/docker
base=$dir/compose.staging.yml
envfile=$dir/.env.staging
export COMPOSE_REMOVE_ORPHANS=false
unset IMAGE_TAG COMPOSE_PROFILES COMPOSE_PROJECT_NAME
compose() { docker compose -p "$project" --env-file "$envfile" -f "$base" "$@"; }
cleanup() {
  docker ps -aq --filter "label=com.docker.compose.project=$project" | xargs -r docker rm -f >/dev/null
  docker network rm "${project}_default" >/dev/null 2>&1 || true
  docker image ls --format '{{.Repository}}:{{.Tag}}' |
    grep -E "^($project/|local/iy-recovery-$project-)" | xargs -r docker image rm >/dev/null || true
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
    command: ['pnpm', 'exec', 'prisma', 'migrate', 'deploy']
YAML
apps=(api media-worker pdf-render-worker admin storefront web)
sidecars=(postgres redis object-store malware-scanner)
for service in "${apps[@]}" "${sidecars[@]}"; do
  ref=alpine:latest
  if [[ " ${apps[*]} " == *" $service "* ]]; then ref="$project/app:\${IMAGE_TAG}"; fi
  cat >> "$base" <<YAML
  $service:
    image: $ref
    env_file: [.env.staging]
    environment:
      IMAGE_TAG: \${IMAGE_TAG}
    entrypoint: ["/bin/sh", "-c"]
    command: ["echo ready > /tmp/ready && exec sleep 900"]
    healthcheck:
      test: ["CMD", "test", "-s", "/tmp/ready"]
      interval: 1s
      timeout: 2s
      retries: 5
YAML
done
cat > "$dir/overlay.yml" <<'YAML'
services:
  bale-support-worker:
    image: alpine:latest
    command: ["sleep", "900"]
  extra-sidecar:
    image: alpine:latest
    command: ["sleep", "900"]
YAML
git add .
git commit -qm previous
old=$(git rev-parse HEAD)
sed -i '/^    command: .*prisma/c\    # Use the image\x27s locked migration command, including on rollback.' "$base"
git commit -qam candidate
new=$(git rev-parse HEAD)
git update-ref refs/remotes/origin/main "$new"
printf 'COMPOSE_PROJECT_NAME=%s\nIMAGE_TAG=%s\n' "$project" "$old" > "$envfile"
docker image tag alpine:latest "$project/app:$old"
docker image tag nginx:1.27-alpine "$project/app:$new"
recover() { scripts/deploy/legacy-recovery.sh "$1" "$old" "$new" "$project"; }
reject() { if "$@"; then echo "expected refusal" >&2; exit 1; fi; }
compose up -d --pull never --wait --wait-timeout 45 "${apps[@]}" "${sidecars[@]}"
compose -f "$dir/overlay.yml" up -d --no-deps --pull never bale-support-worker extra-sidecar
extra=$(compose -f "$dir/overlay.yml" ps -q extra-sidecar)
reject scripts/deploy/legacy-recovery.sh capture "$old" "$new" "wrong-$project"
recover capture
recover check
reject recover capture
echo 'DRIFT=1' >> "$envfile"
reject recover check
sed -i '/^DRIFT=/d' "$envfile"
IMAGE_TAG="$new" compose up -d --pull never --no-deps --wait --wait-timeout 45 "${apps[@]}"
for service in "${apps[@]}"; do
  [[ $(docker inspect -f '{{.Image}}' "$(compose ps -q "$service")") == "$(docker image inspect -f '{{.Id}}' "$project/app:$new")" ]]
done
echo 'Candidate healthy'
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$new/" "$envfile"
docker stop "$(compose ps -q api)" >/dev/null
reject recover verify
oldid=$(docker image inspect -f '{{.Id}}' "$project/app:$old")
pin="local/iy-recovery-$project-api:${oldid#sha256:}"
docker image tag "$project/app:$new" "$pin"
reject recover restore
[[ -z $(compose ps -q api) ]]
docker image tag "$oldid" "$pin"
recover restore
recover check
[[ $(compose -f "$dir/overlay.yml" ps -q extra-sidecar) == "$extra" ]]
[[ -z $(compose ps -aq migrate) ]]
[[ ! -e $dir/releases/$old.yml && ! -e $dir/releases/$old.yml.deployed ]]
IMAGE_TAG="$new" compose up -d --pull never --no-deps --wait --wait-timeout 45 api
recover restore
recover check
docker restart "$(compose -f "$dir/overlay.yml" ps -q bale-support-worker)" >/dev/null
reject recover check
echo 'PASS: full and partial recovery, sidecar preservation and refusal checks'
