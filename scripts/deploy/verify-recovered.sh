#!/usr/bin/env bash
# Validate an application-only recovery from the original pre-manifest
# publication (f3a5977, Publish Images run 50285684599). No paths supplied
# by container labels are opened. Rebuild the old topology from Git.
set -Eeuo pipefail
umask 077
envfile=$1 project=$2 old=$3 candidate=$4 panel=$5
dir=$(dirname "$envfile")
repo=$dir/../..
fail() { echo "Recovery proof rejected: $*" >&2; exit 1; }
[[ $old =~ ^[0-9a-f]{40}$ && $candidate =~ ^[0-9a-f]{40}$ && $old != "$candidate" &&
   $project =~ ^[a-z0-9][a-z0-9_-]*$ && $(sed -n 's/^IMAGE_TAG=//p' "$envfile") == "$old" ]] ||
  fail "unexpected recorded release"
git -C "$repo" merge-base --is-ancestor "$old" "$candidate"
git -C "$repo" diff --quiet "$old" "$candidate" -- apps/api/prisma infrastructure/docker/compose.bale-{panel,production}.yml
state=$dir/releases/recovery-$project-$old-$candidate
[[ -d $state && ! -L $state && ! -L $dir/releases && $(stat -c '%u:%a' "$state") == "$EUID:700" ]] ||
  fail "no private snapshot for this transition"
work=$(mktemp -d "$dir/.proof.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
git -C "$repo" show "$old:infrastructure/docker/compose.staging.yml" > "$work/previous.yml"
files=(-f "$work/previous.yml")
if [[ -n $panel ]]; then
  [[ $panel == "$dir/compose.bale-panel.yml" ]]
  files+=(-f "$panel")
fi
compose() {
  IMAGE_TAG="$old" docker compose -p "$project" --project-directory "$dir" --env-file "$envfile" "${files[@]}" "$@"
}
compare() {
  [[ -f $state/$1 && ! -L $state/$1 && $(stat -c '%u:%a' "$state/$1") == "$EUID:600" ]] &&
    cmp -s - "$state/$1" || fail "snapshot mismatch for $1"
}
compose config --format json | jq -cS . | sha256sum | compare hash
declare -A digest=(
  [api]=fc8577e3a304caded0f60887c63b2dccacbdf310e38bd85eed47682bd9be3823
  [admin]=517b7184f8e10f63804957b196c3783447116fbef19b09d0b75a891c371bc407
  [web]=d3425fb4898878da10bbd5ecd907035f9c2d517926098d16e27bf3416ff2bd4f
  [storefront]=fb0dfd02ccd8b196af2f22dcc54d6df1e254e2ae330da656221183b5b15d6606
  [pdf-render-worker]=e42c92a811cdb1b3baaf621852e68e251cecf134b01c1f2d2cef0cc615900bbf
)
echo 'services:' > "$work/pins.yml"
declare -A ids=()
apps=(api media-worker pdf-render-worker admin storefront web)
for service in "${apps[@]}" bale-support-worker postgres redis object-store malware-scanner; do
  id=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$service")
  [[ $id =~ ^[a-f0-9]{64}$ ]] || fail "ambiguous $service"
  ids[$service]=$id
  case "$service" in
    bale-support-worker|postgres|redis|object-store|malware-scanner)
      docker inspect -f '{{.Id}} {{.State.StartedAt}} {{.RestartCount}}' "$id" | compare "$service"
      continue ;;
    media-worker) name=api ;;
    *) name=$service ;;
  esac
  canonical="ghcr.io/hordekiller/iranyaragh/$name@sha256:${digest[$name]}"
  image=$(docker image inspect -f '{{.Id}}' "$canonical")
  [[ $image =~ ^sha256:[a-f0-9]{64}$ ]] || fail "missing original digest for $service"
  echo "$image" | compare "$service"
  ref="local/iy-recovery-$project-$service:${image#sha256:}"
  [[ $(docker image inspect -f '{{.Id}}' "$ref") == "$image" &&
     $(docker inspect -f '{{.Image}} {{.Config.Image}} {{.State.Running}}' "$id") == "$image $ref true" ]] ||
    fail "unverified $service image"
  printf '  %s:\n    image: %s\n' "$service" "$ref" >> "$work/pins.yml"
done
files+=(-f "$work/pins.yml")
for service in "${apps[@]}"; do
  actual=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "${ids[$service]}")
  [[ $actual =~ ^[a-f0-9]{64}$ && $(compose config --hash "$service") == "$service $actual" ]] ||
    fail "configuration drift for $service"
done
