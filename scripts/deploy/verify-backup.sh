#!/usr/bin/env bash
# Restore into disposable containers on an internal network, without host ports
# or production credentials. Destroy only the unique resources created here.
set -Eeuo pipefail
dump=${1:?dump path}
objects=${2:?object directory}
api=${3:?API image}
(cd "$(dirname "$dump")" && sha256sum -c "$(basename "$dump").sha256")
test -s "$objects/manifest.json"
network="iy-restore-$(openssl rand -hex 10)"
docker network create --internal "$network" >/dev/null
cleanup() {
  docker rm -fv "$network-pg" "$network-s3" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null
}
trap cleanup EXIT
POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_PASSWORD
docker run -d --network "$network" --name "$network-pg" \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=restore_test \
  postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2 >/dev/null
export OBJECT_STORAGE_ACCESS_KEY=restoretest
OBJECT_STORAGE_SECRET_KEY=$(openssl rand -hex 24)
export OBJECT_STORAGE_SECRET_KEY
docker run -d --network "$network" --name "$network-s3" \
  -e RUSTFS_ACCESS_KEY="$OBJECT_STORAGE_ACCESS_KEY" -e RUSTFS_SECRET_KEY="$OBJECT_STORAGE_SECRET_KEY" \
  rustfs/rustfs:1.0.0 server /data --address :9000 >/dev/null
ready=false
for _ in {1..60}; do
  if docker exec "$network-pg" pg_isready -h 127.0.0.1 -U postgres -d restore_test >/dev/null &&
    docker exec "$network-s3" curl -sS -o /dev/null http://localhost:9000/; then ready=true; break; fi
  sleep 2
done
"$ready" || { echo "Isolated restore services did not start" >&2; exit 1; }
docker exec -i "$network-pg" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d restore_test < "$dump"
docker exec "$network-pg" psql -U postgres -d restore_test -At -v ON_ERROR_STOP=1 \
  -c 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL' | grep -Eq '^[1-9][0-9]*$'
if [[ $# == 4 ]]; then
  expected_migrations=$4
  test -s "$expected_migrations"
  migrations=$(docker exec "$network-pg" psql -U postgres -d restore_test -At -v ON_ERROR_STOP=1 \
    -c "SELECT migration_name || '|' || checksum FROM public._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")
  [[ -n $migrations && $(printf '%s\n' "$migrations" | LC_ALL=C sort) == "$(cat "$expected_migrations")" ]] ||
    { echo "Isolated restore migration set does not match target release" >&2; exit 1; }
  docker exec "$network-pg" psql -U postgres -d restore_test -At -v ON_ERROR_STOP=1 \
    -c 'SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL' | grep -qx '0'
fi
docker run -i --rm --network "$network" -v "$objects:/backup:ro" \
  -e OBJECT_STORAGE_ACCESS_KEY -e OBJECT_STORAGE_SECRET_KEY \
  -e OBJECT_STORAGE_ENDPOINT="http://$network-s3:9000" "$api" sh -ec '
  node scripts/restore-objects.mjs
  exec node --input-type=module' <<'JS'
    import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
    import { readFileSync } from "node:fs";
    import { createHash } from "node:crypto";
    const {bucket, objects} = JSON.parse(readFileSync("/backup/manifest.json"));
    const e = process.env;
    const client = new S3Client({endpoint:e.OBJECT_STORAGE_ENDPOINT, region:"us-east-1", forcePathStyle:true,
      credentials:{accessKeyId:e.OBJECT_STORAGE_ACCESS_KEY,secretAccessKey:e.OBJECT_STORAGE_SECRET_KEY}});
    for (const item of objects) {
      const result = await client.send(new GetObjectCommand({Bucket:bucket,Key:item.key}));
      const digest = createHash("sha256");
      for await (const chunk of result.Body) digest.update(chunk);
      if (item.bytes !== result.ContentLength || item.sha256 !== digest.digest("hex")) throw Error("Restored object mismatch");
    }
JS
