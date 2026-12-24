#!/usr/bin/env bash
# Host-local schema recovery, NOT the normal application-image rollback path.
# Verify a paired backup against the selected release before stopping writers.
# Restore into a new database and retain the original, never --clean in place.
set -Eeuo pipefail
umask 077
fail() { echo "Restore refused: $*" >&2; exit 1; }
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
INFRA_DIR="$ROOT/infrastructure/docker"
ENV_FILE="${ENV_FILE:-$INFRA_DIR/.env.staging}"
COMPOSE_FILE="$INFRA_DIR/compose.staging.yml"
DUMP="${1:-}"
MODE="${2:-}"
TARGET="${3:-}"
case "$MODE:$#" in
  --verify-only:3) ;;
  --confirm:4) [[ $4 == --replace-clean-database ]] || fail "missing database replacement acknowledgement" ;;
  *) fail "usage: $0 <dump-file> --verify-only <release-sha> OR <dump-file> --confirm <release-sha> --replace-clean-database" ;;
esac
[[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} ]] || fail "remote Docker override is not allowed"
[[ $TARGET =~ ^[a-f0-9]{40}$ ]] || fail "full target release SHA required"
[[ -s $DUMP && -f $DUMP && ! -L $DUMP ]] || fail "regular, non-empty dump required"
DUMP_DIR="$(cd "$(dirname "$DUMP")" && pwd -P)"
DUMP_BASE="$(basename "$DUMP")"
[[ $DUMP_BASE =~ ^iranyaragh-([0-9]{8}T[0-9]{6}Z)\.dump$ ]] || fail "unrecognized backup filename"
STAMP="${BASH_REMATCH[1]}"
DUMP="$DUMP_DIR/$DUMP_BASE"
OBJECTS="$DUMP_DIR/iranyaragh-objects-$STAMP"
[[ -f $ENV_FILE && ! -L $ENV_FILE ]] || fail "missing or symlinked environment file"
# Mutexes shared by deploy/rollback and backup/retention. This is the separate
# manual schema path; do not invoke it within remote.sh's existing lock.
exec 9>"$INFRA_DIR/.operation.lock"
flock -n 9 || fail "release operation already active"
exec 8>"$DUMP_DIR/.backup.lock"
flock -n 8 || fail "backup or retention already active"

# Check the exact archive, not a sidecar that may name another file.
[[ -f $DUMP.sha256 && ! -L $DUMP.sha256 && -f $DUMP.verified && ! -L $DUMP.verified ]] ||
  fail "checksum and successful paired-backup marker required"
mapfile -t sums < "$DUMP.sha256"
[[ ${#sums[@]} == 1 && ${sums[0]} =~ ^([a-f0-9]{64})\ \ (.+)$ ]] || fail "invalid checksum sidecar"
expected="${BASH_REMATCH[1]}"
[[ ${BASH_REMATCH[2]} == "$DUMP_BASE" && $(sha256sum < "$DUMP") == "$expected  -" ]] || fail "dump checksum mismatch"
[[ -d $OBJECTS && ! -L $OBJECTS && -f $OBJECTS/manifest.json && ! -L $OBJECTS/manifest.json && -s $OBJECTS/manifest.json ]] ||
  fail "paired media manifest required"
jq -e '(.version == 1 or .version == 2) and (.bucket | type == "string" and length > 0) and
  (.objects | type == "array" and all(.[];
    (.key | type == "string" and test("^[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$") and
      (split("/") | all(. != "." and . != ".."))) and
    (.bytes | type == "number" and . >= 0 and floor == .) and
    (.sha256 | type == "string" and test("^[0-9a-f]{64}$")))) and
  (([.objects[].key] | unique | length) == (.objects | length))' "$OBJECTS/manifest.json" >/dev/null ||
  fail "invalid paired media manifest"
[[ -d $OBJECTS/objects && ! -L $OBJECTS/objects ]] || fail "missing media objects directory"
entries=$(jq -r '.objects[] | [.key, (.bytes|tostring), .sha256] | @tsv' "$OBJECTS/manifest.json")
while IFS=$'\t' read -r key bytes hash; do
  [[ -n $key ]] || continue
  file="$OBJECTS/objects/$key"
  [[ -f $file && ! -L $file && $(realpath -e "$file") == "$file" &&
     $(stat -c %s "$file") == "$bytes" && $(sha256sum < "$file") == "$hash  -" ]] ||
    fail "media object missing, symlinked or corrupt"
done <<< "$entries"

project=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$ENV_FILE")
recorded=$(sed -n 's/^IMAGE_TAG=//p' "$ENV_FILE")
db=$(sed -n 's/^POSTGRES_DB=//p' "$ENV_FILE")
user=$(sed -n 's/^POSTGRES_USER=//p' "$ENV_FILE")
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ && $recorded =~ ^[a-f0-9]{40}$ &&
   $db =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ && $user =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]] ||
  fail "unexpected project, database, owner or release identity"
[[ $db != postgres && $db != template0 && $db != template1 && ${COMPOSE_PROJECT_NAME:-$project} == "$project" &&
   -z ${COMPOSE_PROFILES:-} && ${PGDATABASE:-$db} == "$db" && ${PGUSER:-$user} == "$user" ]] ||
  fail "database or project override is not allowed"
[[ $(git -C "$ROOT" rev-parse --verify "$TARGET^{commit}") == "$TARGET" ]] || fail "target commit unavailable"
git -C "$ROOT" merge-base --is-ancestor "$TARGET" "$recorded" || fail "target is not recorded release or its ancestor"
release="$INFRA_DIR/releases/$TARGET.yml"
[[ -s $release && ! -L $release && -f $release.deployed && ! -L $release.deployed ]] ||
  fail "target lacks recorded immutable release evidence"
api_ref=$(jq -er '.services.api.image | select(type == "string")' "$release")
[[ $api_ref =~ ^ghcr\.io/hordekiller/iranyaragh/api@sha256:[a-f0-9]{64}$ ]] || fail "invalid target API digest"
bucket=$(sed -n 's/^OBJECT_STORAGE_BUCKET=//p' "$ENV_FILE")
[[ $(jq -er '.bucket' "$OBJECTS/manifest.json") == "${bucket:-products}" ]] || fail "backup bucket does not match deployment"
endpoint=$(sed -n 's/^OBJECT_STORAGE_ENDPOINT=//p' "$ENV_FILE")
[[ $endpoint == http://object-store:9000 && "${OBJECT_STORAGE_ENDPOINT:-$endpoint}" == "$endpoint" ]] ||
  fail "object storage is not the expected internal project service"
api_image=$(docker image inspect -f '{{.Id}}' "$api_ref")
[[ $api_image =~ ^sha256:[a-f0-9]{64}$ ]] || fail "target API image not present locally"

# Bind archive to the requested release by exact applied migration names and
# checksums. No matching on only a total count.
expected_migrations=$(mktemp)
required_media=""
trap 'rm -f "$expected_migrations"; [[ -z "$required_media" ]] || rm -f "$required_media"' EXIT
migration_paths=$(git -C "$ROOT" ls-tree -r --name-only "$TARGET" -- apps/api/prisma/migrations)
while IFS= read -r path; do
  [[ $path =~ ^apps/api/prisma/migrations/([A-Za-z0-9_]+)/migration\.sql$ ]] || continue
  migration="${BASH_REMATCH[1]}"
  checksum=$(git -C "$ROOT" show "$TARGET:$path" | sha256sum)
  printf '%s|%s\n' "$migration" "${checksum%% *}" >> "$expected_migrations"
done <<< "$migration_paths"
[[ -s $expected_migrations ]] || fail "target migration set unavailable"
LC_ALL=C sort -o "$expected_migrations" "$expected_migrations"

# Never start the disposable verifier if the Docker data filesystem lacks
# the normal release floor and space for a second copy of backup media.
docker_root=$(docker info --format '{{.DockerRootDir}}')
[[ $docker_root == /* && -d $docker_root ]] || fail "Docker storage capacity unavailable"
free_docker=$(df -Pk "$docker_root" | awk 'NR==2 {print $4}')
media_bytes=$(jq '[.objects[].bytes] | add // 0' "$OBJECTS/manifest.json")
[[ $free_docker =~ ^[1-9][0-9]{0,14}$ && $media_bytes =~ ^[0-9]{1,15}$ ]] || fail "Docker storage capacity unavailable"
(( free_docker >= 10485760 + ((media_bytes + 1023) / 1024) )) || fail "insufficient Docker storage for isolated verification"

# Existing isolated verifier uses disposable Docker services on a private
# internal network, with no production DB/media credentials or published ports.
"$SCRIPT_DIR/verify-backup.sh" "$DUMP" "$OBJECTS" "$api_image" "$expected_migrations"
[[ $MODE != --verify-only ]] || { echo "Isolated backup/release compatibility verified. No live service changed."; exit 0; }

# Select writers by exact Compose project and service labels, including the
# separately configured Bale worker and PDF worker, not just base Compose.
declare -A ids=()
writers=()
running=()
inventory() {
  local list id meta owner service state
  list=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project") ||
    fail "unable to list project containers"
  for id in $list; do
    [[ $id =~ ^[a-f0-9]{64}$ ]] || fail "invalid container identity"
    meta=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}}' "$id") ||
      fail "unable to inspect container"
    read -r owner service state <<< "$meta"
    [[ $owner == "$project" && $service =~ ^[a-z0-9-]+$ && ! ${ids[$service]:-} ]] ||
      fail "unrecognized or duplicate service identity"
    case "$state" in running|exited|created) ;; *) fail "unstable service state";; esac
    ids[$service]=$id
    case "$service" in
      api|media-worker|pdf-render-worker|admin|storefront|web|migrate|media-bucket|bale-support-worker)
        writers+=("$id")
        [[ $state != running ]] || running+=("$id") ;;
      postgres|redis|object-store|malware-scanner) [[ $state == running ]] || fail "data service not running";;
      *) fail "unknown service in project" ;;
    esac
  done
  [[ ${ids[api]:-} && ${ids[postgres]:-} && ${ids[object-store]:-} ]] || fail "missing required project services"
}
inventory
pg="${ids[postgres]}"
bale="${ids[bale-support-worker]:-}"
bale_image=""
if [[ -n $bale ]]; then
  bale_ref=$(docker inspect -f '{{.Config.Image}}' "$bale")
  [[ $bale_ref =~ ^ghcr\.io/hordekiller/iranyaragh/api:([a-f0-9]{40})$ ]] || fail "unrecognized Bale worker image"
  worker_release="${BASH_REMATCH[1]}"
  git -C "$ROOT" diff --quiet "$worker_release" "$TARGET" -- apps/api/prisma ||
    fail "existing Bale worker schema differs from restoration target"
  bale_image=$(docker inspect -f '{{.Image}}' "$bale")
  [[ $bale_image =~ ^sha256:[a-f0-9]{64}$ ]] || fail "Bale worker identity unavailable"
fi
if [[ $project == iranyaragh ]]; then
  source "$SCRIPT_DIR/panel-inputs.sh"
  reviewed_inputs "$ENV_FILE" || fail "unverified Bale inputs"
  "$SCRIPT_DIR/panel-topology.sh" "$ENV_FILE" "$TARGET" >/dev/null || fail "unverified Bale topology"
fi

db_admin() { docker exec -i "$pg" psql -X --no-password -U "$user" -d postgres -At -v ON_ERROR_STOP=1 "$@"; }
owner_check=$(db_admin -v db="$db" <<'SQL'
SELECT pg_get_userbyid(datdba) = current_user FROM pg_database WHERE datname = :'db' AND datallowconn;
SQL
)
[[ $owner_check == t ]] || fail "unexpected database ownership or connection policy"
db_size=$(db_admin -v db="$db" <<'SQL'
SELECT pg_database_size(:'db');
SQL
)
free_kib=$(docker exec "$pg" sh -ec 'df -Pk /var/lib/postgresql | awk "NR==2 {print \$4}"')
[[ $db_size =~ ^[1-9][0-9]{0,14}$ && $free_kib =~ ^[1-9][0-9]{0,14}$ ]] || fail "database capacity unavailable"
# Retain the previous database and permit new candidate plus WAL overhead.
# Conservative minimum; real staging must establish the actual peak.
(( free_kib >= 2 * ((db_size + 1023) / 1024) + 524288 )) || fail "insufficient capacity for retained original and candidate"

echo "Stopping exact application writers"
(( ${#running[@]} == 0 )) || docker stop "${running[@]}" >/dev/null || fail "unable to stop every application writer"
assert_stopped() {
  local current id state
  current=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project") ||
    fail "unable to recheck writer inventory"
  [[ $(printf '%s\n' "$current" | LC_ALL=C sort) == "$original" ]] ||
    fail "project container inventory changed during restore"
  for id in "${writers[@]}"; do
    state=$(docker inspect -f '{{.State.Status}}' "$id")
    [[ $state == exited || $state == created ]] || fail "application writer not stopped"
  done
}
original=$(printf '%s\n' "${ids[@]}" | LC_ALL=C sort)
assert_stopped
active_clients() {
  db_admin -v db="$db" <<'SQL'
SELECT count(*) FROM pg_stat_activity WHERE datname = :'db';
SQL
}
[[ $(active_clients) == 0 ]] || fail "other DB clients remain connected; they were not terminated"

nonce=$(openssl rand -hex 10)
[[ $nonce =~ ^[a-f0-9]{20}$ ]] || fail "unique candidate identity unavailable"
candidate="iy_restore_$nonce"
retained="iy_retained_$nonce"
echo "Creating clean candidate $candidate; original retained as $retained only on successful swap."
db_admin -v candidate="$candidate" <<'SQL'
CREATE DATABASE :"candidate" TEMPLATE template0;
SQL
# No --clean into current DB. No automatic deletion on error; a candidate can
# be inspected by the operator and old database remains intact.
docker exec -i "$pg" pg_restore --username="$user" --dbname="$candidate" \
  --exit-on-error --single-transaction --no-owner --no-acl < "$DUMP" ||
  fail "candidate restore failed; original DB unchanged; services remain stopped"
candidate_migrations=$(docker exec "$pg" psql -X --no-password -U "$user" -d "$candidate" -At -v ON_ERROR_STOP=1 \
  -c "SELECT migration_name || '|' || checksum FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")
[[ -n $candidate_migrations && $(printf '%s\n' "$candidate_migrations" | LC_ALL=C sort) == "$(cat "$expected_migrations")" ]] ||
  fail "candidate release migrations do not match; original DB unchanged"
failed_migrations=$(docker exec "$pg" psql -X --no-password -U "$user" -d "$candidate" -At -v ON_ERROR_STOP=1 \
  -c "SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")
[[ $failed_migrations == 0 ]] || fail "candidate contains unfinished migrations"
assert_stopped
[[ $(active_clients) == 0 && $(sha256sum < "$DUMP") == "$expected  -" ]] ||
  fail "DB clients or archive changed before cutover"

# A DB/media backup was taken sequentially. Require evidence that the candidate's
# referenced objects actually occur in that manifest. READY sources may already
# have been cleaned; their retained renditions (and door attachments), plus
# in-processing sources, must be covered by the selected backup.
required_media=$(mktemp)
docker exec "$pg" psql -X --no-password -U "$user" -d "$candidate" -At -v ON_ERROR_STOP=1 \
  -c '/* required_media */ SELECT jsonb_build_object(
    $$key$$, "objectKey", $$bytes$$, "bytes"::text, $$sha256$$, btrim("checksumSha256"))
    FROM public."ProductMediaRendition"
    UNION ALL SELECT jsonb_build_object(
      $$key$$, "objectKey", $$bytes$$, "bytes"::text, $$sha256$$, btrim("checksumSha256"))
    FROM public."DoorAttachment"
    UNION ALL SELECT jsonb_build_object(
      $$key$$, "objectKey", $$bytes$$, coalesce("bytes", "declaredBytes")::text, $$sha256$$, btrim("checksumSha256"))
    FROM public."ProductMedia" WHERE state::text IN ($$UPLOADED$$, $$PROCESSING$$)' > "$required_media" ||
  fail "candidate media references unavailable; original database unchanged"
jq -e --slurpfile required "$required_media" '
  (.objects | map({key: .key, value: .}) | from_entries) as $entries |
  all($required[]; . as $row | $entries[$row.key] as $entry |
    ($row.key | type == "string" and length > 0) and ($entry != null) and
    ($row.bytes == null or (($entry.bytes | tostring) == $row.bytes)) and
    ($row.sha256 == null or ($entry.sha256 == $row.sha256)))' "$OBJECTS/manifest.json" >/dev/null ||
  fail "candidate media references are missing or inconsistent in the backup"
assert_stopped
[[ $(active_clients) == 0 ]] || fail "DB clients appeared; original database unchanged"

# No live object writes, policy changes or repairs occur in schema cutover.
# Only the manifest is mounted read-only. Inject the fixed checked-in verifier
# into the exact immutable target API image, without printing credentials/data.
export IMAGE_TAG="$TARGET" COMPOSE_REMOVE_ORPHANS=false
compose() { docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"; }
source "$SCRIPT_DIR/backup-image.sh"
[[ -s "$SCRIPT_DIR/verify-live-media.mjs" && ! -L "$SCRIPT_DIR/verify-live-media.mjs" ]] ||
  fail "live media verifier is unavailable"
program=$(cat "$SCRIPT_DIR/verify-live-media.mjs")
echo "Verifying existing live media compatibility read-only."
backup_api "$api_image" -v "$OBJECTS/manifest.json:/app/verify-live-media-manifest.json:ro" api \
  node --input-type=module -e "$program" -- --verify-live-media ||
  fail "live media differs or is unverifiable; no swap or media change attempted"
assert_stopped
[[ $(active_clients) == 0 ]] || fail "DB clients appeared; original database unchanged"

# Two catalog renames in one transaction; never DROP current DB, never
# force-disconnect others. If this fails, inspect names before any retry.
db_admin -v db="$db" -v candidate="$candidate" -v retained="$retained" <<'SQL'
BEGIN;
ALTER DATABASE :"db" ALLOW_CONNECTIONS false;
ALTER DATABASE :"db" RENAME TO :"retained";
ALTER DATABASE :"candidate" RENAME TO :"db";
COMMIT;
SQL
echo "Restored target $TARGET; retained original $retained (connections disabled)."
echo "All writers remain stopped. Do not run plain compose up; it could reapply newer migrations."
if [[ -n $bale ]]; then
  echo "Bale worker $bale ($bale_image) remains stopped. Review outbox replay and exact image compatibility before any explicit restart."
fi
echo "Launch only the exact target release through the separately reviewed manual recovery runbook."
