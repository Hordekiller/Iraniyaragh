#!/usr/bin/env bash
# One-time, host-local recovery for a running pre-manifest installation.
# Never writes release evidence or executes the forward deployment.
set -Eeuo pipefail
umask 077
fail() { echo "Recovery refused: $*" >&2; exit 1; }
[[ $# == 4 && $2 =~ ^[0-9a-f]{40}$ && $3 =~ ^[0-9a-f]{40}$ && $4 =~ ^[a-z0-9][a-z0-9_-]*$ ]] ||
  fail "usage: $0 capture|check|restore|verify OLD_SHA NEW_SHA PROJECT"
op=$1 old=$2 new=$3 project=$4
cd "$(dirname "$0")/../.."
dir=$PWD/infrastructure/docker
envfile=$dir/.env.staging
base=infrastructure/docker/compose.staging.yml
exec 9>"$dir/.operation.lock"
flock -n 9 || fail "operation in progress"
[[ $(git rev-parse HEAD) == "$new" && $old != "$new" ]]
git merge-base --is-ancestor "$old" "$new"
git merge-base --is-ancestor "$new" origin/main
git diff --quiet HEAD -- infrastructure/docker scripts/deploy
git diff --quiet "$old" "$new" -- apps/api/prisma infrastructure/docker/compose.bale-{panel,production}.yml ||
  fail "Prisma or Bale configuration changed"
[[ $(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$envfile") == "$project" ]] || fail "project mismatch"
recorded=$(sed -n 's/^IMAGE_TAG=//p' "$envfile")
[[ -f $envfile && ! -L $envfile ]] || fail "expected regular environment file"
[[ $recorded == "$old" || $recorded == "$new" ]] || fail "unexpected deployed tag"
[[ ! -e $dir/releases/$old.yml.deployed ]] || fail "use signed rollback for a recorded deployment"
[[ -z ${COMPOSE_PROFILES:-} && -z ${COMPOSE_PROJECT_NAME:-} ]] || fail "unexpected Compose environment"
export COMPOSE_REMOVE_ORPHANS=false
work=$(mktemp -d "$dir/.recovery.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
git show "$old:$base" > "$work/previous.yml"
# Permit only the removal of this one migration command. Compare every other byte.
sed "s|^    command: \\['pnpm', 'exec', 'prisma', 'migrate', 'deploy'\\]$|    # Use the image's locked migration command, including on rollback.|" "$work/previous.yml" |
  cmp -s - "$base" || fail "unexpected Compose drift"
apps=(api media-worker pdf-render-worker admin storefront web)
state=$dir/releases/recovery-$project-$old-$new
source scripts/deploy/panel-inputs.sh
reviewed_inputs "$envfile" || { echo "Unverified Bale role inputs" >&2; exit 1; }
panel=$(scripts/deploy/panel-topology.sh "$envfile" "$old")
panel_files=()
if [[ -n $panel ]]; then panel_files=(-f "$panel"); fi
compose() {
  IMAGE_TAG="$old" docker compose -p "$project" --project-directory "$dir" --env-file "$envfile" \
    -f "$work/previous.yml" "${panel_files[@]}" "$@"
}
id() {
  local cid
  cid=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$1")
  [[ $cid =~ ^[0-9a-f]{64}$ ]] || fail "expected one $1 container"
  echo "$cid"
}
healthy() {
  local status
  status=$(docker inspect -f '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$1")
  case "$2" in
    media-worker|pdf-render-worker|bale-support-worker) [[ $status == running: || $status == running:healthy ]] ;;
    *) [[ $status == running:healthy ]] ;;
  esac
}
image_id() { docker image inspect -f '{{.Id}}' "$1"; }
pin() { echo "local/iy-recovery-$project-$1:${2#sha256:}"; }
# The old topology explicitly sets IMAGE_TAG on each app. Hash the effective
# configuration without ever writing a rendered environment to disk.
compose config --format json | jq -cS . | sha256sum > "$work/hash"
if [[ $op == capture ]]; then
  [[ $(git rev-parse origin/main) == "$new" ]] || fail "candidate is not current main"
  [[ $recorded == "$old" && ! -e $state ]] || fail "wrong baseline or capture already exists"
  live=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$(id api)")
  [[ $live =~ ^[a-f0-9]{64}$ && $(compose config --hash api) == "api $live" ]] || fail "legacy API configuration drift"
  mkdir -p "$dir/releases"
  mkdir "$work/snapshot"
  cp "$work/hash" "$work/snapshot/hash"
  for service in "${apps[@]}"; do
    cid=$(id "$service")
    healthy "$cid" "$service" || fail "unhealthy $service"
    ref=$(compose config --format json | jq -er --arg s "$service" '.services[$s].image')
    [[ $ref == *":$old" && $(docker inspect -f '{{.Config.Image}}' "$cid") == "$ref" ]] ||
      fail "unexpected $service reference"
    image=$(docker inspect -f '{{.Image}}' "$cid")
    [[ $(image_id "$ref") == "$image" ]] || fail "$service tag moved"
    docker image tag "$image" "$(pin "$service" "$image")"
    echo "$image" > "$work/snapshot/$service"
  done
  for service in bale-support-worker postgres redis object-store malware-scanner; do
    cid=$(id "$service")
    healthy "$cid" "$service" || fail "unhealthy $service"
    docker inspect -f '{{.Id}} {{.State.StartedAt}} {{.RestartCount}}' "$cid" > "$work/snapshot/$service"
  done
  mv -T "$work/snapshot" "$state"
fi
cmp -s "$work/hash" "$state/hash" || fail "previous configuration changed"
sidecars() {
  local service cid
  for service in bale-support-worker postgres redis object-store malware-scanner; do
    cid=$(id "$service")
    healthy "$cid" "$service" || fail "unhealthy $service"
    docker inspect -f '{{.Id}} {{.State.StartedAt}} {{.RestartCount}}' "$cid" |
      cmp -s - "$state/$service" || fail "$service restarted or replaced"
  done
}
sidecars
echo 'services:' > "$work/pins.yml"
for service in "${apps[@]}"; do
  image=$(cat "$state/$service")
  [[ $image =~ ^sha256:[0-9a-f]{64}$ ]]
  ref=$(pin "$service" "$image")
  [[ $(image_id "$ref") == "$image" ]] || fail "lost pin for $service"
  printf '  %s:\n    image: %s\n' "$service" "$ref" >> "$work/pins.yml"
done
case "$op" in
  capture|check) [[ $recorded == "$old" ]] ;;
  verify) [[ $recorded == "$new" ]] ;;
  restore)
    compose -f "$work/pins.yml" up -d --no-deps --no-build --pull never "${apps[@]}"
    # Compose --wait rejects the intentionally healthcheck-disabled workers.
    deadline=$((SECONDS + 300))
    while :; do
      ready=true
      for service in "${apps[@]}"; do
        cid=$(id "$service")
        healthy "$cid" "$service" || ready=false
      done
      if [[ $ready == true ]]; then break; fi
      (( SECONDS < deadline )) || fail "application readiness timeout"
      sleep 3
    done
    sidecars ;;
  *) fail "unknown operation" ;;
esac
for service in "${apps[@]}"; do
  cid=$(id "$service")
  healthy "$cid" "$service" || fail "unhealthy $service"
  if [[ $service == api ]]; then
    [[ $(scripts/deploy/panel-topology.sh "$envfile" "$old") == "$panel" ]] || fail "panel role changed"
    filter='with_entries(select(.key | test("^(SUPPORT_CHAT_|BALE_)")))'
    live=$(docker inspect -f '{{json .Config.Env}}' "$cid" |
      jq -cS "map(capture(\"^(?<key>[^=]+)=(?<value>.*)$\";\"s\")) | from_entries | $filter" | sha256sum)
    expected=$(compose config --format json | jq -cS "(.services.api.environment // {}) | $filter" | sha256sum)
    [[ $live == "$expected" ]] || fail "panel settings changed"
  fi
  expected=$(cat "$state/$service")
  if [[ $op == verify ]]; then
    ref=$(jq -er --arg s "$service" '.services[$s].image' "$dir/releases/$new.yml")
    [[ $ref =~ @sha256:[a-f0-9]{64}$ && -f $dir/releases/$new.yml.deployed ]]
    expected=$(image_id "$ref")
  fi
  [[ $(docker inspect -f '{{.Image}}' "$cid") == "$expected" ]] || fail "$service image mismatch"
done
if [[ $op == restore && $recorded == "$new" ]]; then
  sed -i "s/^IMAGE_TAG=$new$/IMAGE_TAG=$old/" "$envfile"
fi
echo "$op complete for $project. Verify public routes and Bale independently."
