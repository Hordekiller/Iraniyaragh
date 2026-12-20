#!/usr/bin/env bash
#
# Back up everything a deploy can lose: the database and the product-media
# objects.
#
# Both halves matter and neither is sufficient alone. The database holds the
# media rows and the catalogue, but restoring it without the objects would point
# published products at images that no longer exist, and restoring objects
# without the database would attach them to nothing.
#
# Called automatically by deploy.sh before migrations run, so a schema change can
# always be undone. A backup that has never been restored is not a backup, so
# the verification steps in RUNBOOK.md restore one before the first production
# deploy is trusted.
#
# The object half runs inside the API image because that is the only image that
# carries the S3 client; there is no S3 CLI on the host.

set -Eeuo pipefail

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../infrastructure/docker" && pwd)"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env.staging}"
BACKUP_DIR="${BACKUP_DIR:-${INFRA_DIR}/backups}"
COMPOSE_FILE="${INFRA_DIR}/compose.staging.yml"
PGHOST="${PGHOST:-postgres}"
PGUSER="${PGUSER:-$(grep -E '^POSTGRES_USER=' "${ENV_FILE}" | cut -d= -f2-)}"
PGDATABASE="${PGDATABASE:-$(grep -E '^POSTGRES_DB=' "${ENV_FILE}" | cut -d= -f2-)}"

[[ -f "${ENV_FILE}" ]] || { echo "missing ${ENV_FILE}" >&2; exit 1; }

umask 077
mkdir -p "${BACKUP_DIR}"
exec 8>"$BACKUP_DIR/.backup.lock"
flock -n 8 || { echo "another backup is active" >&2; exit 1; }
# Restrict before writing anything: both halves contain customer and staff data.
umask 077

source "$(dirname "$0")/release-space.sh"
release_space before-backup "$BACKUP_DIR" || { echo "Insufficient or unknown storage" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="${BACKUP_DIR}/iranyaragh-${STAMP}.dump"
OBJECTS="${BACKUP_DIR}/iranyaragh-objects-${STAMP}"

source "$(dirname "$0")/backup-image.sh"
pins=()
recorded=$(sed -n 's/^IMAGE_TAG=//p' "$ENV_FILE")
[[ $recorded =~ ^[a-f0-9]{40}$ ]]
export IMAGE_TAG="$recorded"
if [[ -f $INFRA_DIR/releases/$recorded.yml.deployed ]]; then
  pins=(-f "$INFRA_DIR/releases/$recorded.yml")
fi
compose() {
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" "${pins[@]}" "$@"
}

identity=$(backup_identity) || { echo "Backup requires the recorded healthy API image" >&2; exit 1; }
api=${identity#* }
for target in "$DUMP" "$OBJECTS" "$DUMP.sha256" "$DUMP.verified"; do
  [[ ! -e $target && ! -L $target ]] || exit 1
done
echo "Dumping ${PGDATABASE} to ${DUMP}"
# The user must be passed explicitly. `pg_dump` otherwise falls back to the OS
# user of the host shell, which is not the database role: on a VPS that runs the
# deploy as root, libpq tries to connect as "root" and PostgreSQL answers
# `FATAL: role "root" does not exist`. The env file's POSTGRES_USER is the role
# that actually owns the schema, so use it and -d for the database as well.
# --clean/--if-exists makes the dump restorable onto a non-empty database, and
# --no-owner avoids failing when the restoring role owns different objects.
compose exec -T postgres \
  pg_dump --username="${PGUSER}" --dbname="${PGDATABASE}" \
  --clean --if-exists --no-owner --format=custom > "${DUMP}"

if [[ ! -s "${DUMP}" ]]; then
  echo "dump is empty; refusing to record a backup" >&2
  rm -f "${DUMP}"
  exit 1
fi

echo "Backing up product media objects to ${OBJECTS}"
mkdir -p "${OBJECTS}"
# The API image runs as `USER node` (uid 1000), and it is that user which writes
# the objects into this bind mount. A directory created by root is root-owned and,
# under the restrictive umask above, not writable by uid 1000 -- so the container
# failed with EACCES on mkdir and the whole backup was refused. Chowned here
# rather than running the container as root, so the backup uses exactly the same
# user as the image does everywhere else, and the files it writes stay owned by
# that user.
chown 1000:1000 "${OBJECTS}"
chmod 0700 "${OBJECTS}"
# Backups require an already healthy object store. Do not even ask
# Compose to reconcile a mutable infrastructure reference.
for _ in $(seq 1 30); do
  if compose ps --format json object-store 2>/dev/null | grep -q '"Health":"healthy"'; then
    break
  fi
  sleep 2
done
compose ps --format json object-store 2>/dev/null | grep -q '"Health":"healthy"' \
  || { echo "object store did not become healthy; refusing to record a backup without its objects" >&2; rm -rf "${OBJECTS}" "${DUMP}"; exit 1; }
[[ $(backup_identity) == "$identity" ]]
backup_api "$api" -v "${OBJECTS}:/backup" api \
  node scripts/backup-objects.mjs

if [[ ! -s "${OBJECTS}/manifest.json" ]]; then
  # An empty store is legitimate on a first deploy, but a missing manifest means
  # the backup script did not actually finish, so it must not be recorded.
  echo "object backup produced no manifest; refusing to record a backup" >&2
  rm -rf "${OBJECTS}" "${DUMP}"
  exit 1
fi

(cd "$BACKUP_DIR" && sha256sum "$(basename "$DUMP")" > "$(basename "$DUMP").sha256")
[[ $(backup_identity) == "$identity" ]]
release_space before-restore "$BACKUP_DIR" || { echo "Insufficient or unknown restore space" >&2; exit 1; }
verifier="$(cd "$(dirname "$0")" && pwd)/verify-backup.sh"
# Publish both checksums atomically only after the isolated restore passed.
(
  cd "$BACKUP_DIR"
  seal=$(mktemp .verified.XXXXXXXX)
  trap 'rm -f -- "$seal"' EXIT
  sha256sum "iranyaragh-$STAMP.dump" "iranyaragh-objects-$STAMP/manifest.json" > "$seal"
  "$verifier" "iranyaragh-$STAMP.dump" "$PWD/iranyaragh-objects-$STAMP" "$api"
  sha256sum -c "$seal"
  ln -T -- "$seal" "iranyaragh-$STAMP.dump.verified"
)
echo "Restore verified for $STAMP. Review retention with python3 scripts/deploy/backup-retention.py"
