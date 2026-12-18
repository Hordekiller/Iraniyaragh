#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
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
    scripts/deploy/backup-postgres.sh ;;
  deploy)
    test "$(git rev-parse HEAD)" = "$sha"
    test "$(git rev-parse origin/main)" = "$sha"
    mkdir -p "$dir/releases"
    temp=$(mktemp "$dir/releases/.tmp.XXXXXXXX")
    trap 'rm -f "$temp"' EXIT
    printf '%s' "$3" | base64 -d | jq -er --arg sha "$sha" '
      select(.sha==$sha and .schema==1) | .images as $images |
      {api:"api", "media-worker":"api", "media-bucket":"api", migrate:"api-migrate",
       "pdf-render-worker":"pdf-render-worker", admin:"admin", storefront:"storefront", web:"web"} |
      map_values(. as $name | $images[$name] as $hash |
        if ($hash|test("^sha256:[a-f0-9]{64}$")) then
          {image: ("ghcr.io/hordekiller/iranyaragh/" + $name + "@" + $hash)}
        else error("Invalid image digest") end) | {services: .}' > "$temp"
    if [[ -e "$RELEASE_OVERRIDE" ]]; then cmp "$temp" "$RELEASE_OVERRIDE"; fi
    mv "$temp" "$RELEASE_OVERRIDE"
    scripts/deploy/deploy.sh
    touch "$RELEASE_OVERRIDE.deployed" ;;
  rollback)
    [[ -s $RELEASE_OVERRIDE && -f $RELEASE_OVERRIDE.deployed ]]
    git merge-base --is-ancestor "$sha" "$previous"
    git diff --quiet "$sha" "$previous" -- apps/api/prisma
    git diff --quiet "$previous" HEAD -- apps/api/prisma
    scripts/deploy/backup-postgres.sh
    scripts/deploy/rollback.sh "$sha" ;;
  *) exit 2 ;;
esac </dev/null
