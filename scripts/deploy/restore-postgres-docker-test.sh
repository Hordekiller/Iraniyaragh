#!/usr/bin/env bash
# Exercise the exact recovery swap on the hosted CI job's disposable PG18
# service. No production connection, credentials, containers or backups.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${PG_CI_CONTAINER:-} =~ ^[a-f0-9]{64}$ ]] || { echo 'Hosted disposable PostgreSQL service required' >&2; exit 1; }
[[ $(docker inspect -f '{{.Config.Image}}' "$PG_CI_CONTAINER") == postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2 ]] ||
  { echo 'Unexpected PostgreSQL image' >&2; exit 1; }
db() { docker exec -i "$PG_CI_CONTAINER" psql -X --no-password -U app_test -d "$1" -At -v ON_ERROR_STOP=1 "${@:2}"; }
[[ $(db postgres -c 'SHOW server_version_num') =~ ^18[0-9]{4}$ ]]
[[ $(db postgres -c "SELECT count(*) FROM pg_database WHERE datname='iraniyaragh_ci_test' AND pg_get_userbyid(datdba)='app_test'") == 1 ]]
d=$(mktemp -d)
suffix=$(openssl rand -hex 10)
[[ $suffix =~ ^[a-f0-9]{20}$ ]]
original="iy_ci_original_$suffix"
candidate="iy_ci_candidate_$suffix"
retained="iy_ci_retained_$suffix"
conflict="iy_ci_conflict_$suffix"
cleanup() {
  rm -rf "$d"
  # This job's fresh PostgreSQL service is destroyed automatically by CI.
  # Avoid forced disconnection and database deletion even for these fixtures.
}
trap cleanup EXIT
script="$(dirname "${BASH_SOURCE[0]}")/restore-postgres.sh"
# Extract exactly the production transaction. Fail if its explicit structure
# changes; tests must be revisited rather than silently testing a copy.
awk '/^BEGIN;$/ {capture=1} capture {print} /^COMMIT;$/ && capture {exit}' "$script" > "$d/swap.sql"
[[ $(wc -l < "$d/swap.sql") == 5 ]]
grep -Fx 'ALTER DATABASE :"db" ALLOW_CONNECTIONS false;' "$d/swap.sql"
grep -Fx 'ALTER DATABASE :"db" RENAME TO :"retained";' "$d/swap.sql"
grep -Fx 'ALTER DATABASE :"candidate" RENAME TO :"db";' "$d/swap.sql"
for name in "$original" "$candidate" "$conflict"; do
  db postgres -v fixture="$name" <<'SQL'
CREATE DATABASE :"fixture" TEMPLATE template0;
SQL
done
db "$original" -c 'CREATE TABLE witness(n integer NOT NULL); INSERT INTO witness VALUES (1);'
db "$conflict" -c 'CREATE TABLE witness(n integer NOT NULL); INSERT INTO witness VALUES (2);'
# Use the exact archive/restore flags used by the real recovery flow.
docker exec "$PG_CI_CONTAINER" pg_dump --username=app_test --dbname="$conflict" --clean --if-exists --no-owner --format=custom > "$d/fixture.dump"
test -s "$d/fixture.dump"
docker exec -i "$PG_CI_CONTAINER" pg_restore --username=app_test --dbname="$candidate" --exit-on-error --single-transaction --no-owner --no-acl < "$d/fixture.dump"
[[ $(db "$candidate" -c 'SELECT n FROM witness') == 2 ]]
# An occupied retained database name must fail atomically. The preceding
# ALLOW_CONNECTIONS change must also roll back.
if db postgres -v db="$original" -v candidate="$candidate" -v retained="$conflict" < "$d/swap.sql" > "$d/failure.log" 2>&1; then
  echo 'Expected occupied retained name to refuse swap' >&2; exit 1
fi
[[ $(db "$original" -c 'SELECT n FROM witness') == 1 ]]
[[ $(db "$candidate" -c 'SELECT n FROM witness') == 2 ]]
[[ $(db postgres -v fixture="$original" <<'SQL'
SELECT datallowconn FROM pg_database WHERE datname=:'fixture';
SQL
) == t ]]
echo 'PASS atomic refusal preserves original and candidate'
db postgres -v db="$original" -v candidate="$candidate" -v retained="$retained" < "$d/swap.sql"
[[ $(db "$original" -c 'SELECT n FROM witness') == 2 ]]
[[ $(db postgres -v fixture="$retained" <<'SQL'
SELECT datallowconn FROM pg_database WHERE datname=:'fixture';
SQL
) == f ]]
if db "$retained" -c 'SELECT n FROM witness' > "$d/failure.log" 2>&1; then
  echo 'Retained original unexpectedly accepts connections' >&2; exit 1
fi
# Verify retained data only within this disposable service, without dropping
# the original. Production recovery does NOT re-enable connections itself.
db postgres -v fixture="$retained" <<'SQL'
ALTER DATABASE :"fixture" ALLOW_CONNECTIONS true;
SQL
[[ $(db "$retained" -c 'SELECT n FROM witness') == 1 ]]
echo 'PASS candidate restored and promoted; original remains recoverable'
