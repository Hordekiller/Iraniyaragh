#!/usr/bin/env bash
# Read-only snapshot. Print only a continuity fingerprint and (if obsolete)
# a single proven renderer ID. No expanded environment is logged or persisted.
set -Eeuo pipefail
fail() { echo "Unsafe release topology: $*" >&2; exit 1; }
envfile=$1 base=$2 target=$3 override=${4:-}
dir=$(dirname "$envfile")
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$envfile")
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ && $target =~ ^[a-f0-9]{40}$ ]] || fail "invalid project or SHA"
[[ ${COMPOSE_PROJECT_NAME:-$project} == "$project" && -z ${COMPOSE_PROFILES:-} ]] || fail "unexpected project or profiles"
export IMAGE_TAG="$target" COMPOSE_REMOVE_ORPHANS=false
source "$(dirname "$0")/panel-inputs.sh"
reviewed_inputs "$envfile" || { echo "Unverified Bale role inputs" >&2; exit 1; }
panel=$("$(dirname "$0")/panel-topology.sh" "$envfile" "$target")
panel_files=()
if [[ -n $panel ]]; then panel_files=(-f "$panel"); fi
files=(-f "$base" "${panel_files[@]}")
if [[ -n $override ]]; then
  # Derive the image set from Git topology before applying any override.
  required=$(docker compose --env-file "$envfile" -f "$base" config --format json |
    jq -c '.services | del(.postgres,.redis,."object-store",."malware-scanner") | keys')
  [[ $override == "$dir/releases/$target.yml" && -s $override ]] || fail "unexpected override"
  # Signed release overrides are generated as JSON by release-images.jq.
  jq -e --argjson required "$required" '(.services | keys) == $required and keys == ["services"] and (.services | type == "object" and
    all(to_entries[]; (.value | keys == ["image"]) and
      (.key as $k | .value.image | test("^ghcr.io/hordekiller/iranyaragh/" +
      (if $k == "media-worker" or $k == "media-bucket" then "api"
       elif $k == "migrate" then "api-migrate" else $k end) + "@sha256:[a-f0-9]{64}$"))))' "$override" >/dev/null
  files+=(-f "$override")
fi
compose() { docker compose --env-file "$envfile" "${files[@]}" "$@"; }
services=$(compose config --services)
declare -A wanted=() seen=()
for name in $services; do
  case "$name" in
    api|media-worker|pdf-render-worker|admin|storefront|web|migrate|media-bucket|postgres|redis|object-store|malware-scanner) ;;
    *) fail "unrecognized target service" ;;
  esac
  wanted[$name]=1
done
[[ ${wanted[api]:-} && ${wanted[web]:-} ]] || fail "missing API or web"
# Refuse to merge an unknown service even if it only comes from the override.
[[ $(compose config --format json | jq -er '.name') == "$project" ]] || fail "project mismatch"
ids=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project")
obsolete=-
protected=()
for id in $ids; do
  [[ $id =~ ^[a-f0-9]{64}$ ]] || fail "invalid container ID"
  meta=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}' "$id")
  read -r owner name <<< "$meta"
  [[ $owner == "$project" && $name =~ ^[a-z0-9-]+$ ]] || fail "unexpected owner"
  [[ ! ${seen[$name]:-} ]] || fail "duplicate service $name"
  seen[$name]=1
  case "$name" in
    bale-support-worker|postgres|redis|object-store|malware-scanner)
      if [[ $name != bale-support-worker ]]; then
        [[ ${wanted[$name]:-} ]] || fail "missing data service $name"
        [[ $(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id") == healthy ]] ||
          fail "unhealthy dependency $name"
        hash=$(compose config --hash "$name")
        active=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$id")
        [[ $active =~ ^[a-f0-9]{64}$ && $hash == "$name $active" ]] ||
          fail "configuration drift for $name"
      fi
      state=$(docker inspect -f '{{.State.Status}} {{.State.StartedAt}} {{.RestartCount}}' "$id")
      [[ $state == running\ * ]] || fail "$name stopped"
      protected+=("$name $id $state") ;;
    api)
      sources=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")
      IFS=, read -ra paths <<< "$sources"
      if [[ -n $panel ]]; then
        paths=("${paths[0]}" "${paths[@]:2}")
        protected+=("panel $panel")
      fi
      [[ ${#paths[@]} -ge 1 && ${#paths[@]} -le 2 ]] || fail "unknown API overlays"
      if [[ ${paths[0]} == "$dir"/.recovery.????????/previous.yml ]]; then
        # The old temporary paths are labels only. Never reopen either file.
        [[ -n $override && ${#paths[@]} == 2 && ${paths[1]} == "${paths[0]%/*}/pins.yml" ]] ||
          fail "unexpected recovery topology"
        previous=$(sed -n 's/^IMAGE_TAG=//p' "$envfile")
        "$(dirname "$0")/verify-recovered.sh" "$envfile" "$project" "$previous" "$target" "$panel"
      else
        [[ ${paths[0]} == "$dir/compose.staging.yml" || ${paths[0]} == "$dir"/.compose.rollback.??????.yml ]] ||
          fail "unexpected API base"
        if (( ${#paths[@]} == 2 )); then
          [[ ${paths[1]%/*} == "$dir/releases" && ${paths[1]##*/} =~ ^[a-f0-9]{40}\.yml$ ]] ||
            fail "unreproduced API overlay"
        fi
        if [[ -n $override ]]; then
          # Rebuild the live API definition from its original Git base and
          # digest override. Refuse unknown overlay effects and host drift.
          live_sha=$(docker inspect -f '{{json .Config.Env}}' "$id" |
            jq -er '[.[] | select(startswith("IMAGE_TAG=")) | ltrimstr("IMAGE_TAG=")] | select(length == 1) | .[0]')
          [[ $live_sha =~ ^[a-f0-9]{40}$ ]] || fail "unknown live API version"
          source_files=()
          if (( ${#paths[@]} == 2 )); then
            [[ ${paths[1]} == "$dir/releases/$live_sha.yml" ]] || fail "API override version mismatch"
            source_files=(-f "${paths[1]}")
          fi
          actual=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$id")
          expected=$(git -C "$dir/../.." show "$live_sha:infrastructure/docker/compose.staging.yml" |
            IMAGE_TAG="$live_sha" docker compose --project-directory "$dir" --env-file "$envfile" \
              -f - "${panel_files[@]}" "${source_files[@]}" config --hash api)
          [[ $actual =~ ^[a-f0-9]{64}$ && $expected == "api $actual" ]] || fail "live API configuration drift"
        fi
      fi
      # Compare actual integration keys and values, including omitted keys.
      # Only this new opt-in flag has an unambiguous absent = literal false default.
      # Other integration values, including explicit empty/null and true, stay strict.
      filter='with_entries(select(.key | test("^(SUPPORT_CHAT_|BALE_)"))) | if has("SUPPORT_CHAT_IMAGE_ENABLED") then . else . + {"SUPPORT_CHAT_IMAGE_ENABLED":"false"} end'
      live=$(docker inspect -f '{{json .Config.Env}}' "$id" |
        jq -cS "map(capture(\"^(?<key>[^=]+)=(?<value>.*)$\";\"s\")) | from_entries | $filter" | sha256sum)
      next=$(compose config --format json | jq -cS "(.services.api.environment // {}) | $filter" | sha256sum)
      [[ $live == "$next" ]] || fail "API Bale settings differ"
      protected+=("api $live") ;;
    storefront)
      if [[ ! ${wanted[storefront]:-} ]]; then
        previous=$(sed -n 's/^IMAGE_TAG=//p' "$envfile")
        [[ $previous =~ ^[a-f0-9]{40}$ ]] || fail "unknown renderer release"
        ref="ghcr.io/hordekiller/iranyaragh/storefront:$previous"
        if [[ -n $override ]]; then
          [[ -f $dir/releases/$previous.yml.deployed ]] || fail "unrecorded renderer"
          ref=$(jq -er '.services.storefront.image' "$dir/releases/$previous.yml")
          [[ $ref =~ ^ghcr\.io/hordekiller/iranyaragh/storefront@sha256:[a-f0-9]{64}$ ]] || fail "unexpected renderer image"
        fi
        [[ $(docker inspect -f '{{.Config.Image}}' "$id") == "$ref" ]] || fail "unrecognized renderer"
        obsolete=$id
      fi ;;
    media-worker|pdf-render-worker|admin|web|migrate|media-bucket)
      [[ ${wanted[$name]:-} ]] || fail "unexpected service $name" ;;
    *) fail "unrecognized live service" ;;
  esac
done
[[ ${seen[api]:-} ]] || fail "no API baseline"
for name in postgres redis object-store malware-scanner; do
  [[ ! ${wanted[$name]:-} || ${seen[$name]:-} ]] || fail "missing $name"
done
fingerprint=$(printf '%s\n' "${protected[@]}" | LC_ALL=C sort | sha256sum)
echo "${fingerprint%% *} $obsolete"
