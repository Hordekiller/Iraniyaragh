#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
export COMPOSE_REMOVE_ORPHANS=false
cd /opt/iranyaragh
op=$1
sha=$2
[[ $sha =~ ^[0-9a-f]{40}$ ]]
dir=$PWD/infrastructure/docker
exec 9>"$dir/.operation.lock"
flock -n 9
git diff --quiet HEAD --
test -z "$(git ls-files --others --exclude-standard -- scripts/deploy infrastructure/docker)"
git fetch -q origin main
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
git merge-base --is-ancestor "$sha" origin/main
previous=$(sed -n 's/^IMAGE_TAG=//p' "$dir/.env.staging")
[[ $previous =~ ^[a-f0-9]{40}$ ]]
export RELEASE_OVERRIDE="$dir/releases/$sha.yml"
case "$op" in
  verify-backup)
    test "$previous" = "$sha"
    # Validate the API role without mounting its verifier in a backup job.
    source scripts/deploy/panel-inputs.sh
    reviewed_inputs "$dir/.env.staging" || { echo "Unverified Bale role inputs" >&2; exit 1; }
    scripts/deploy/panel-topology.sh "$dir/.env.staging" "$sha" >/dev/null
    scripts/deploy/backup-postgres.sh ;;
  deploy)
    test "$(git rev-parse HEAD)" = "$sha"
    test "$(git rev-parse origin/main)" = "$sha"
    mkdir -p "$dir/releases"
    temp=$(mktemp "$dir/releases/.tmp.XXXXXXXX")
    trap 'rm -f "$temp"' EXIT
    printf '%s' "$3" | base64 -d | jq -er --arg sha "$sha" -f scripts/deploy/release-images.jq > "$temp"
    if [[ -e "$RELEASE_OVERRIDE" ]]; then cmp "$temp" "$RELEASE_OVERRIDE"; fi
    mv "$temp" "$RELEASE_OVERRIDE"
    scripts/deploy/deploy.sh
    touch "$RELEASE_OVERRIDE.deployed" ;;
  rollback)
    [[ -s $RELEASE_OVERRIDE && -f $RELEASE_OVERRIDE.deployed ]]
    git merge-base --is-ancestor "$sha" "$previous"
    git diff --quiet "$sha" "$previous" -- apps/api/prisma
    git diff --quiet "$previous" HEAD -- apps/api/prisma
    # A fresh SSH shell has no panel inputs. Resolve them before preflight
    # and keep the independent checks in topology and rollback.
    source scripts/deploy/panel-inputs.sh
    reviewed_inputs "$dir/.env.staging" || { echo "Unverified Bale role inputs" >&2; exit 1; }
    topology=$(mktemp "$dir/.compose.rollback.XXXXXX.yml")
    trap 'rm -f "$topology"' EXIT
    git show "$sha:infrastructure/docker/compose.staging.yml" > "$topology"
    baseline=$(scripts/deploy/release-topology.sh "$dir/.env.staging" "$topology" "$sha" "$RELEASE_OVERRIDE")
    export PROTECTED_CONTINUITY="${baseline%% *}"
    scripts/deploy/backup-postgres.sh
    scripts/deploy/rollback.sh "$sha" ;;
  *) exit 2 ;;
esac </dev/null
