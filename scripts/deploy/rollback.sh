#!/usr/bin/env bash
#
# Roll back to a previously deployed image tag.
#
#   ./rollback.sh <full-commit-sha>
#
# The images are pulled, not built: the rollback target is a commit whose images
# CI already published, so the host needs the same artefacts it would have run
# originally rather than a local rebuild.
#
# This rolls back the application images only. It deliberately does NOT run any
# migration: `prisma migrate deploy` only ever moves a schema forward, so
# running it from the old release's migration set cannot undo the new release's
# migrations, and would apply whatever else the old set considers pending. If
# the failed deploy changed the schema, restoring the pre-migrate backup is the
# only correct way back -- deploy.sh writes that backup before every migration.
#
# The target tag is recorded in deploy.sh's output, and the previous value stays
# in the env file until the next successful deploy overwrites it.

set -Eeuo pipefail
export COMPOSE_REMOVE_ORPHANS=false
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../infrastructure/docker" && pwd)"
ENV_FILE="${ENV_FILE:-${INFRA_DIR}/.env.staging}"
# Roll back the target topology as well as its images. The pre-renderer web
# image serves static files and has no storefront image: using today's Compose
# would try to pull a nonexistent image for that old SHA and prevent rollback.
COMPOSE_FILE="$(mktemp "${INFRA_DIR}/.compose.rollback.XXXXXX.yml")"
trap 'rm -f "${COMPOSE_FILE}"' EXIT

TARGET="${1:-}"
[[ -n "${TARGET}" ]] || { echo "usage: $0 <full-commit-sha>" >&2; exit 1; }
[[ -f "${ENV_FILE}" ]] || { echo "missing ${ENV_FILE}" >&2; exit 1; }

# Accept only a full commit SHA, the only tag CI publishes. This keeps a rollback
# from silently resolving to `latest` or to whatever a branch name points at.
if [[ ! "${TARGET}" =~ ^[0-9a-f]{40}$ ]]; then
  echo "${TARGET} is not a full 40-character commit SHA." >&2
  echo "Look in the env file for the IMAGE_TAG recorded by the last deploy." >&2
  exit 1
fi

git -C "${INFRA_DIR}/../.." show "${TARGET}:infrastructure/docker/compose.staging.yml" > "${COMPOSE_FILE}" \
  || { echo "could not read Compose topology for ${TARGET}; fetch the release commit first" >&2; exit 1; }

source "$SCRIPT_DIR/panel-inputs.sh"
reviewed_inputs "$ENV_FILE" || { echo "Unverified Bale role inputs" >&2; exit 1; }
panel=$("$SCRIPT_DIR/panel-topology.sh" "$ENV_FILE" "$TARGET")
override=()
if [[ -n $panel ]]; then override=(-f "$panel"); fi
if [[ -n "${RELEASE_OVERRIDE:-}" ]]; then override+=(-f "$RELEASE_OVERRIDE"); fi
compose() { IMAGE_TAG="${TARGET}" docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" "${override[@]}" "$@"; }

AVAILABLE_SERVICES="$(compose config --services)" \
  || { echo "target release Compose configuration is invalid" >&2; exit 1; }
APPLICATION_SERVICES=()
HEALTHY_SERVICES=()
for service in api media-worker pdf-render-worker admin storefront web; do
  if grep -qx "${service}" <<< "${AVAILABLE_SERVICES}"; then
    APPLICATION_SERVICES+=("${service}")
    case "${service}" in api|admin|storefront|web) HEALTHY_SERVICES+=("${service}");; esac
  fi
done
[[ " ${APPLICATION_SERVICES[*]} " == *" api "* && " ${APPLICATION_SERVICES[*]} " == *" web "* ]] \
  || { echo "target release lacks the required API/web services" >&2; exit 1; }

snapshot() {
  "$SCRIPT_DIR/release-topology.sh" "$ENV_FILE" "$COMPOSE_FILE" "$TARGET" "${RELEASE_OVERRIDE:-}"
}
baseline=$(snapshot)
read -r continuity obsolete <<< "$baseline"
[[ ${PROTECTED_CONTINUITY:-$continuity} == "$continuity" ]] || { echo "Protected services changed" >&2; exit 1; }
echo "Rolling back to ${TARGET}"
compose pull "${APPLICATION_SERVICES[@]}" || { echo "could not pull the images for ${TARGET}" >&2; exit 1; }
[[ $(snapshot) == "$baseline" ]] || exit 1
# Never reconcile dependencies, migrations or project-wide orphans.
compose up -d --no-deps --pull never "${APPLICATION_SERVICES[@]}"

READY=0
for _ in $(seq 1 60); do
  ALL_HEALTHY=1
  for service in "${HEALTHY_SERVICES[@]}"; do
    compose ps --format json "${service}" 2>/dev/null | grep -q '"Health":"healthy"' || ALL_HEALTHY=0
  done
  for service in media-worker pdf-render-worker; do
    if [[ " ${APPLICATION_SERVICES[*]} " == *" ${service} "* ]]; then
      compose ps --format json "${service}" 2>/dev/null | grep -q '"State":"running"' || ALL_HEALTHY=0
    fi
  done
  if [[ "${ALL_HEALTHY}" = 1 ]]; then
    READY=1
    break
  fi
  sleep 5
done
[[ "${READY}" = "1" ]] || { echo "FAILED: application services not healthy after rollback" >&2; exit 1; }

[[ $(snapshot) == "$baseline" ]] || exit 1
# Only a preflighted obsolete storefront may be retired. Defer removal
# until the replacement tier is healthy and recheck the exact project ID.
if [[ $obsolete != - ]]; then
  docker rm -f "$obsolete"
  [[ $(snapshot) == "$continuity -" ]] || exit 1
fi

sed -i.bak -E "s/^IMAGE_TAG=.*/IMAGE_TAG=${TARGET}/" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"

echo "Rolled back to ${TARGET} (schema unchanged)."
echo "If the failed deploy migrated the schema, this is not enough -- restore the"
echo "pre-migrate backup so the code and schema match again:"
echo "  ./restore-postgres.sh ${BACKUP_DIR:-${INFRA_DIR}/backups}/<dump> --verify-only ${TARGET}"
echo "  ./restore-postgres.sh ${BACKUP_DIR:-${INFRA_DIR}/backups}/<dump> --confirm ${TARGET} --replace-clean-database"
echo "See RUNBOOK.md for the separate schema recovery and controlled writer restart."
