#!/usr/bin/env bash
# Existing-stack operations only. The caller holds the operation lock and
# supplies a validated, digest-only override. Never traverse dependencies.
set -Eeuo pipefail
phase=$1 envfile=$2 base=$3 target=$4 override=$5 panel=${6:-}
export IMAGE_TAG="$target" COMPOSE_REMOVE_ORPHANS=false
files=(-f "$base")
if [[ -n $panel ]]; then
  [[ $panel == "$(dirname "$envfile")/compose.bale-panel.yml" ]]
  files+=(-f "$panel")
fi
files+=(-f "$override")
compose() { docker compose --env-file "$envfile" "${files[@]}" "$@"; }
up() { compose up -d --no-deps --no-build --pull never "$@"; }
case "$phase" in
  pull)
    compose pull --policy missing migrate media-bucket api media-worker pdf-render-worker admin storefront web ;;
  migrate)
    compose run --rm --no-deps --pull never migrate ;;
  start)
    # Restore dependency gates explicitly, without starting or replacing
    # the existing data tier, scanner, or worker from a different overlay.
    compose run --rm --no-deps --pull never media-bucket
    up --wait --wait-timeout 300 api
    up --wait --wait-timeout 300 admin storefront
    up web media-worker pdf-render-worker ;;
  *) exit 2 ;;
esac
