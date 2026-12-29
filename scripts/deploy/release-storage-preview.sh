#!/usr/bin/env bash
# A bounded, read-only inventory. Run only when the host is stable.
set -Eeuo pipefail
export LC_ALL=C

fail() { printf 'Storage preview unavailable: %s\n' "$1" >&2; exit 1; }
sha_pattern='^[a-f0-9]{40}$'
if (( $# != 3 )); then
  fail 'usage: release-storage-preview.sh <absolute-release-checkout> <rollback-sha> <historical-sha>'
fi
[[ $1 == /* && -d $1 ]] || fail 'an absolute deployed checkout is required'
rollback=$2 historical=$3
[[ $rollback =~ $sha_pattern && $historical =~ $sha_pattern && $rollback != "$historical" ]] ||
  fail 'expected distinct full rollback and historical SHAs'

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
dir=$(cd "$1/infrastructure/docker" 2>/dev/null && pwd -P) || fail 'deployment checkout is unavailable'
lock="$dir/.operation.lock"
[[ -f $lock && ! -L $lock ]] || fail 'the existing release lock is unavailable'
exec 9<"$lock"
flock -sn 9 || fail 'another release operation is active'

envfile="$dir/.env.staging"
[[ -f $envfile && ! -L $envfile ]] || fail 'recorded runtime configuration is unavailable'
# Read only the two published operational identifiers. Never load the env file.
current=$(sed -n 's/^IMAGE_TAG=//p' "$envfile")
project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$envfile")
[[ $current =~ $sha_pattern && $project =~ ^[a-z0-9][a-z0-9_-]{0,63}$ ]] ||
  fail 'invalid recorded release or Compose project'
[[ $current != "$historical" && $current != "$rollback" ]] || fail 'the release roles must be distinct'

read_pins() {
  jq -ce '
    def role_names:
      {api:"api", "media-worker":"api", "media-bucket":"api", migrate:"api-migrate",
       "pdf-render-worker":"pdf-render-worker", admin:"admin", storefront:"storefront", web:"web"};
    if keys != ["services"] or (.services | type != "object" or keys != (role_names | keys)) then
      error("unexpected release schema")
    else .services | to_entries | map(
      .key as $role | .value |
      if keys == ["image"] and (.image | type == "string" and
        test("^ghcr[.]io/hordekiller/iranyaragh/" + role_names[$role] + "@sha256:[a-f0-9]{64}$"))
      then {key: $role, value: .image} else error("invalid release pin") end
    ) | from_entries end
  ' "$1" 2>/dev/null
}

shopt -s nullglob
markers=("$dir"/releases/*.yml.deployed)
(( ${#markers[@]} > 0 && ${#markers[@]} <= 64 )) || fail 'deployed release inventory is absent or exceeds the preview bound'
for release in "$current" "$rollback" "$historical"; do
  [[ -f $dir/releases/$release.yml.deployed ]] || fail 'a requested release has no deployed marker'
done
pins=()
for marker in "${markers[@]}"; do
  release=${marker##*/}; release=${release%.yml.deployed}
  pinfile=${marker%.deployed}
  [[ $release =~ $sha_pattern && -f $marker && ! -L $marker && -f $pinfile && ! -L $pinfile &&
    $(stat -c %s -- "$pinfile") -le 16384 ]] || fail 'invalid release pin metadata'
  pin=$(read_pins "$pinfile") || fail 'a deployed release has invalid pins'
  pins+=("$(jq -cn --arg release "$release" --argjson refs "$pin" '{release:$release,refs:$refs}')")
done
pins_json=$(printf '%s\n' "${pins[@]}" | jq -cs '.')

[[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} ]] || fail 'an explicit Docker host or context is configured'
engine() { timeout 5s docker --context default "$@" 2>/dev/null; }
container_ids=$(engine ps --all --quiet --no-trunc) || fail 'container inventory timed out'
image_ids=$(engine image ls --all --quiet --no-trunc | sort -u) || fail 'image inventory timed out'
mapfile -t containers <<< "$container_ids"
mapfile -t images <<< "$image_ids"
(( ${#containers[@]} <= 128 && ${#images[@]} <= 128 )) || fail 'Docker inventory exceeds the preview bound'
for id in "${containers[@]}"; do [[ $id =~ ^[a-f0-9]{64}$ ]] || fail 'invalid container ID'; done
for id in "${images[@]}"; do [[ $id =~ ^sha256:[a-f0-9]{64}$ ]] || fail 'invalid local image ID'; done

capture_containers() {
  engine container inspect --format \
    '{"image":{{json .Image}},"project":{{json (index .Config.Labels "com.docker.compose.project")}},"role":{{json (index .Config.Labels "com.docker.compose.service")}},"state":{{json .State.Status}},"health":{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}}}' \
    "${containers[@]}" | jq -csS 'sort_by(.image, .project, .role, .state, .health)'
}
capture_images() {
  engine image inspect --format \
    '{"id":{{json .Id}},"refs":{{json .RepoDigests}},"tags":{{json .RepoTags}},"logicalBytes":{{json .Size}}}' \
    "${images[@]}" | jq -csS 'map(.refs |= ((. // []) | sort) | .tags |= ((. // []) | sort)) | sort_by(.id)'
}
containers_json=$(capture_containers) || fail 'container metadata changed or timed out'
images_json=$(capture_images) || fail 'image metadata changed or timed out'

docker_root=$(engine info --format '{{.DockerRootDir}}') || fail 'Docker storage mount unavailable'
[[ $docker_root == /* && -d $docker_root && -d $dir/backups ]] || fail 'Docker or default backup mount unavailable'
free_kib() { timeout 5s df -Pk -- "$1" 2>/dev/null | awk 'NR==2 && $4 ~ /^[0-9]+$/ { print $4 }'; }
docker_free=$(free_kib "$docker_root") || fail 'cannot check Docker free space'
backup_free=$(free_kib "$dir/backups") || fail 'cannot check backup free space'
[[ $docker_free =~ ^[0-9]+$ && $backup_free =~ ^[0-9]+$ ]] || fail 'invalid mount capacity'

# Tags, digests and service health can change without changing listed IDs.
[[ $(capture_containers) == "$containers_json" ]] || fail 'Docker container metadata changed during capture'
[[ $(capture_images) == "$images_json" ]] || fail 'Docker image metadata changed during capture'

[[ $(engine ps --all --quiet --no-trunc) == "$container_ids" &&
  $(engine image ls --all --quiet --no-trunc | sort -u) == "$image_ids" ]] ||
  fail 'Docker inventory changed during capture'

jq -nce --arg current "$current" --arg rollback "$rollback" --arg historical "$historical" \
  --arg project "$project" --argjson releases "$pins_json" --argjson containers "$containers_json" \
  --argjson images "$images_json" --argjson dockerFreeKiB "$docker_free" --argjson backupFreeKiB "$backup_free" \
  -f "$script_dir/release-storage-preview.jq" 2>/dev/null || fail 'invalid or incomplete preview evidence'
