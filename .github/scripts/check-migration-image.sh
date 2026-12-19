#!/usr/bin/env bash
# Exercise the exact image CMD twice on a new database with no external route.
set -Eeuo pipefail
network="migration-test-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
image="iy-local/api-migrate:$GITHUB_SHA"
db=
cleanup() {
  if [[ -n "$db" ]]; then docker rm -fv "$db" >/dev/null; fi
  docker network rm "$network" >/dev/null
}
docker network create --internal "$network" >/dev/null
trap cleanup EXIT
db=$(docker run -d --network "$network" --network-alias postgres \
  -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=ci_test \
  postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2)
for _ in {1..45}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U fixture -d ci_test >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U fixture -d ci_test
migrate() {
  timeout 180 docker run --rm --network "$network" \
    -e DATABASE_URL=postgresql://fixture:fixture@postgres:5432/ci_test \
    "$image" "$@"
}
migrate
migrate
migrate node node_modules/prisma/build/index.js migrate status
