#!/usr/bin/env bash
# Print only the approved API overlay path, never the environment or bind source.
# The separate worker configuration is evidence only, never a Compose input.
set -Eeuo pipefail
fail() { echo "Panel preflight refused: $*" >&2; exit 1; }
envfile=$1 target=$2
dir=$(dirname "$envfile")
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$envfile")
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ && $target =~ ^[a-f0-9]{40}$ ]] || fail "project or version"
one() {
  docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$1"
}
labels() { docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$1"; }
api=$(one api)
[[ $api =~ ^[a-f0-9]{64}$ ]] || fail "expected one API"
panel=$dir/compose.bale-panel.yml
worker=$dir/compose.bale-production.yml
base=$dir/compose.staging.yml
sources=$(labels "$api")
IFS=, read -ra chain <<< "$sources"
[[ ${chain[0]:-} == "$base" || ${chain[0]:-} == "$dir"/.compose.rollback.??????.yml ||
   ${chain[0]:-} == "$dir"/.recovery.????????/previous.yml ]] || fail "unknown base"
index=1
if [[ ${chain[1]:-} == "$panel" ]]; then index=2; fi
if (( ${#chain[@]} > index )); then
  last=${chain[index]}
  [[ ${#chain[@]} == "$((index+1))" ]] || fail "unknown overlays"
  if [[ ${chain[0]} == "$dir"/.recovery.????????/previous.yml ]]; then
    [[ $last == "${chain[0]%/*}/pins.yml" ]] || fail "unknown recovery override"
  else
    [[ ${last%/*} == "$dir/releases" && ${last##*/} =~ ^[a-f0-9]{40}\.yml$ ]] || fail "unknown digest override"
  fi
fi
if (( index == 1 )); then
  # A running panel must never silently fall back to the base-only API.
  docker inspect -f '{{json .Mounts}}' "$api" | jq -e 'all(.Destination != "/run/bale-panel/panel.json")' >/dev/null
  exit 0
fi
aux=$(one bale-support-worker)
[[ $aux =~ ^[a-f0-9]{64}$ && $(labels "$aux") == "$base,$worker" ]] || fail "worker topology"
[[ $(docker inspect -f '{{.State.Status}}' "$aux") == running ]] || fail "worker not running"
[[ $(sha256sum < "$panel") == '79b5443d63e0b9f7ceb01487737fa0cb29340336ce9b5edd85370d2aefcb97d5  -' &&
   $(sha256sum < "$worker") == '68809999da95955dda9d5708252274c250812dd236ed56f92e1e20abbf494dea  -' ]] ||
  fail "unreviewed overlay revision"
git -C "$dir/../.." diff --quiet "$target" -- infrastructure/docker/compose.bale-{panel,production}.yml ||
  fail "target overlay differs"
# Re-render using the same approved host inputs. Missing interpolation is a
# blocker, never a reason to copy a secret or infer a value from the worker.
expected=$(IMAGE_TAG="$target" docker compose --env-file "$envfile" -f "$base" -f "$panel" config --format json |
  jq -ceS '.services.api.volumes | select(length==1) | .[0] |
    select(.target=="/run/bale-panel/panel.json" and .type=="bind" and .read_only==true) | .source' | sha256sum)
actual=$(docker inspect -f '{{json .Mounts}}' "$api" |
  jq -ceS 'select(length==1) | .[0] |
    select(.Destination=="/run/bale-panel/panel.json" and .Type=="bind" and .RW==false) | .Source' | sha256sum)
[[ $actual == "$expected" ]] || fail "panel bind mismatch"
echo "$panel"
