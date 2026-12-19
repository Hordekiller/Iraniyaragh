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

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="${BACKUP_DIR}/iranyaragh-${STAMP}.dump"
OBJECTS="${BACKUP_DIR}/iranyaragh-objects-${STAMP}"

compose() {
  docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" "$@"
}

[[ ! -e "$DUMP" && ! -e "$OBJECTS" ]] || exit 1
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
# `--no-deps` is deliberate: the backup must not depend on the API image being
# up, and a first deploy runs this before anything is started. The object store
# is the one dependency it genuinely has, so it is started and awaited here
# instead of being assumed. Without that, a first deploy has no store yet and
# the S3 client fails to connect, which previously meant no backup was taken
# before the very first migration ran.
# A rollback can back up a release with a different checked-out topology.
# Never reconcile an existing object store just to read its contents.
compose up -d --no-recreate --no-deps object-store
for _ in $(seq 1 30); do
  if compose ps --format json object-store 2>/dev/null | grep -q '"Health":"healthy"'; then
    break
  fi
  sleep 2
done
compose ps --format json object-store 2>/dev/null | grep -q '"Health":"healthy"' \
  || { echo "object store did not become healthy; refusing to record a backup without its objects" >&2; rm -rf "${OBJECTS}" "${DUMP}"; exit 1; }
compose run --rm --no-deps -v "${OBJECTS}:/backup" api \
  node scripts/backup-objects.mjs

if [[ ! -s "${OBJECTS}/manifest.json" ]]; then
  # An empty store is legitimate on a first deploy, but a missing manifest means
  # the backup script did not actually finish, so it must not be recorded.
  echo "object backup produced no manifest; refusing to record a backup" >&2
  rm -rf "${OBJECTS}" "${DUMP}"
  exit 1
fi

(cd "$BACKUP_DIR" && sha256sum "$(basename "$DUMP")" > "$(basename "$DUMP").sha256")
api=$(compose config --images api)
"$(dirname "$0")/verify-backup.sh" "$DUMP" "$OBJECTS" "$api"
touch "$DUMP.verified"

# Never evict either of the last two verified pairs, even after a long gap.
# Legacy and incomplete backups require operator review.
days=${BACKUP_RETENTION_DAYS:-14}
[[ $days =~ ^[0-9]+$ ]]
mapfile -t verified < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'iranyaragh-*.dump.verified' -printf '%f\n' | sort -r)
for marker in "${verified[@]:2}"; do
  [[ $marker =~ ^iranyaragh-([0-9]{8}T[0-9]{6}Z)\.dump\.verified$ ]] || continue
  stamp=${BASH_REMATCH[1]}
  [[ -n $(find "$BACKUP_DIR/$marker" -mtime "+$days" -print) ]] || continue
  file="$BACKUP_DIR/iranyaragh-$stamp.dump"
  rm -f -- "$file" "$file.sha256" "$file.verified"
  rm -rf -- "$BACKUP_DIR/iranyaragh-objects-$stamp"
done
echo "Restore verified for $STAMP"
