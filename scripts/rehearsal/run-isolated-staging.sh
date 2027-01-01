#!/usr/bin/env bash
# REVIEW CANDIDATE. Run only on a fresh GitHub-hosted disposable runner.
set -Eeuo pipefail
umask 077
fail(){ echo "REHEARSAL_BLOCKED: $*" >&2; exit 1; }
[[ $# == 2 && $1 == --execute-isolated && $2 =~ ^[0-9a-f]{40}$ ]] || fail 'explicit exact SHA required'
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]] || fail 'GitHub-hosted disposable runner only'
[[ ${GITHUB_EVENT_NAME:-} == pull_request || ${GITHUB_EVENT_NAME:-} == workflow_dispatch ]] || fail 'unsupported event'
branch=release/commerce-final
if [[ $GITHUB_EVENT_NAME == pull_request ]]; then
  [[ ${GITHUB_HEAD_REF:-} == "$branch" && -n ${GITHUB_REPOSITORY:-} && ${REHEARSAL_PR_REPO:-} == "$GITHUB_REPOSITORY" && ${REHEARSAL_PR_BASE:-} == main && ${REHEARSAL_PR_NUMBER:-} == 725 ]] || fail 'same-repository integration draft PR only'
else
  [[ ${GITHUB_REF:-} == "refs/heads/$branch" ]] || fail 'integration branch manual dispatch only'
fi
[[ $2 == "${GITHUB_SHA:-}" && $(git rev-parse HEAD) == "$2" ]] || fail 'SHA mismatch'
[[ -z $(git status --porcelain --untracked-files=no) ]] || fail 'tracked source not clean'
sha=$2
[[ ${GITHUB_EVENT_NAME} != pull_request || $(git show -s --format=%P "$sha" | awk '{print $2}') == "${REHEARSAL_PR_HEAD:-}" && ${REHEARSAL_PR_HEAD:-} =~ ^[0-9a-f]{40}$ ]] || fail 'PR merge/head mismatch'
command -v docker >/dev/null || fail 'Docker unavailable'
command -v openssl >/dev/null || fail 'OpenSSL unavailable'
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
[[ $(docker context show) == default && $(docker context inspect default --format '{{.Endpoints.docker.Host}}') == unix:///var/run/docker.sock ]] || fail 'nonlocal Docker'
project="iyr$(openssl rand -hex 8)"
root=$(mktemp -d)
builder="$project-builder"
registry="local/$project"
db="${project}_test"
restore="${project}_restore_test"
source="$root/source"
network="${project}_default"
envfile="$source/infrastructure/docker/.env.staging"
overlay="$root/isolated.yml"
configured=false
build_created=false
# Compose runs with a clean environment: no shell-inherited owner values, credentials or override files.
clean(){ env -i PATH="$PATH" HOME="$HOME" "$@"; }
compose(){ clean docker compose -p "$project" --env-file "$envfile" -f "$source/infrastructure/docker/compose.staging.yml" -f "$overlay" "$@"; }
cleanup(){
  local result=$? cleanup_failed=false tag
  trap - EXIT
  if [[ $configured == true ]]; then compose down --volumes --remove-orphans --timeout 20 >/dev/null 2>&1 || cleanup_failed=true; fi
  if [[ $build_created == true ]]; then docker buildx rm "$builder" >/dev/null 2>&1 || cleanup_failed=true; fi
  for image in api api-migrate admin storefront pdf-render-worker web; do
    tag="$registry/iranyaragh/$image:$sha"
    if docker image inspect "$tag" >/dev/null 2>&1; then
      docker image rm "$tag" >/dev/null 2>&1 || cleanup_failed=true
    fi
  done
  rm -rf -- "$root" || cleanup_failed=true
  if [[ $cleanup_failed == true ]]; then
    echo "REHEARSAL_BLOCKED: scoped cleanup failed; runner must be discarded" >&2
    [[ $result != 0 ]] || result=1
  fi
  exit "$result"
}
trap cleanup EXIT
mkdir -p "$source" "$root/tls" "$root/acme"
# Preserve ordinary source permissions for the unprivileged build runtime.
# Only this committed source extraction uses 022; the outer root and synthetic secrets stay private.
(umask 022; git archive "$sha" | tar --no-same-owner -xf - -C "$source")
guard="$source/scripts/rehearsal/staging-topology.mjs"
[[ -f $guard && ! -e $envfile && ! -e $source/infrastructure/docker/.env.newsletter ]] || fail 'guard missing or unexpected tracked environment file'
grep -Fx '**/.env' "$source/.dockerignore" >/dev/null && grep -Fx '**/.env.*' "$source/.dockerignore" >/dev/null || fail 'build context environment exclusion missing'
# Private CA and internal-only canonical hostname; no Certbot or external domain request.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$project local CA" -keyout "$root/ca.key" -out "$root/ca.pem" >/dev/null 2>&1
openssl req -new -newkey rsa:2048 -nodes -subj '/CN=iraniyaragh.com' -keyout "$root/tls/privkey.pem" -out "$root/request.csr" >/dev/null 2>&1
printf 'subjectAltName=DNS:iraniyaragh.com\nextendedKeyUsage=serverAuth\n' > "$root/cert.ext"
openssl x509 -req -in "$root/request.csr" -CA "$root/ca.pem" -CAkey "$root/ca.key" -CAcreateserial -days 1 -extfile "$root/cert.ext" -out "$root/tls/fullchain.pem" >/dev/null 2>&1
openssl verify -CAfile "$root/ca.pem" -verify_hostname iraniyaragh.com "$root/tls/fullchain.pem" >/dev/null || fail 'private TLS certificate rejected'
chmod 0755 "$root/tls" "$root/acme"
chmod 0644 "$root/ca.pem" "$root/tls/fullchain.pem"
# All credentials fresh synthetic, generated here; never take secret inputs from CI.
pg=$(openssl rand -hex 32); cache=$(openssl rand -hex 32)
cat > "$envfile" <<EOF
IMAGE_TAG=$sha
APP_ENVIRONMENT=staging
IMAGE_REGISTRY=$registry
POSTGRES_USER=iyr
POSTGRES_DB=$db
POSTGRES_PASSWORD=$pg
DATABASE_URL=postgresql://iyr:$pg@postgres:5432/$db?schema=public
REDIS_PASSWORD=$cache
REDIS_URL=redis://:$cache@redis:6379
TLS_DIR=$root/tls
ACME_WEBROOT_DIR=$root/acme
PDF_SECCOMP_PROFILE=$source/infrastructure/docker/chromium-seccomp.json
AUTH_JWT_ISSUER=$project
AUTH_HASH_KEY_VERSION=1
AUTH_HASH_SECRET=$(openssl rand -hex 32)
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
AUTH_TOTP_ENCRYPTION_KEY=$(openssl rand -hex 32)
PUBLIC_WEB_ORIGIN=https://iraniyaragh.com
STOREFRONT_ORIGIN=https://iraniyaragh.com
CORS_ORIGINS=https://iraniyaragh.com
OBJECT_STORAGE_UPLOAD_ENDPOINT=https://iraniyaragh.com
PUBLIC_MEDIA_ORIGIN=https://iraniyaragh.com/media/products
OBJECT_STORAGE_ENDPOINT=http://object-store:9000
OBJECT_STORAGE_BUCKET=products
OBJECT_STORAGE_REGION=us-east-1
OBJECT_STORAGE_ACCESS_KEY=$(openssl rand -hex 16)
OBJECT_STORAGE_SECRET_KEY=$(openssl rand -hex 32)
OBJECT_STORAGE_FORCE_PATH_STYLE=true
PRODUCT_MEDIA_MAX_ASSETS=12
PRODUCT_MEDIA_MAX_VIDEOS=3
PRODUCT_MEDIA_IMAGE_MAX_BYTES=20971520
PRODUCT_MEDIA_MAX_IMAGE_PIXELS=40000000
PRODUCT_MEDIA_UPLOAD_TTL_SECONDS=900
PRODUCT_MEDIA_WORKER_CONCURRENCY=2
PAYMENT_PROVIDER_MODE=disabled
SMS_PROVIDER_MODE=disabled
ALLOW_DATABASE_SEED=false
E2E_STAFF_EMAIL=rehearsal@example.invalid
E2E_STAFF_PASSWORD=$(openssl rand -hex 32)
E2E_STAFF_TOTP_SECRET=$(openssl rand 20 | base32 | tr -d '=\n')
EOF
node "$guard" flags >> "$envfile"
unset pg cache
node "$guard" overlay "$project" > "$overlay"
compose config --format json > "$root/resolved.json" || fail 'unsupported Compose override/config'
node "$guard" check "$project" "$sha" "$root" "$root/resolved.json"
# Standard runners advertise 14 GB SSD; peak footprint is unmeasured.
# Refuse low disk instead of pruning unrelated images/cache or skipping targets.
dockerRoot=$(docker info --format '{{.DockerRootDir}}')
space(){ local available; available=$(df -Pk "$dockerRoot" | awk 'NR==2{print $4}'); [[ $available =~ ^[0-9]+$ && $available -ge $1 ]] || fail 'insufficient measured Docker disk space'; }
space 12582912
# Keep the entire generated environment outside the build context.
mv "$envfile" "$root/isolated.env"
# Sidecar pulls and build dependency downloads happen before any application container starts.
for sidecar in postgres redis object-store malware-scanner; do
  ref=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).services[process.argv[2]].image)' "$root/resolved.json" "$sidecar")
  docker pull "$ref"
  docker image inspect --format 'sidecar {{.Id}} {{json .RepoDigests}}' "$ref"
done
docker buildx create --name "$builder" --driver docker-container >/dev/null
build_created=true
build() {
  local name=$1 file=$2; shift 2
  space 4194304
  clean docker buildx build --builder "$builder" --platform linux/amd64 --load --provenance=false \
    --label "org.opencontainers.image.revision=$sha" --label "org.opencontainers.image.source=https://github.com/${GITHUB_REPOSITORY}" \
    -t "$registry/iranyaragh/$name:$sha" -f "$source/infrastructure/docker/$file.Dockerfile" "$@" "$source"
  [[ $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$registry/iranyaragh/$name:$sha") == "$sha" ]] || fail 'image label mismatch'
  docker image inspect -f "$name {{.Id}} SHA=$sha" "$registry/iranyaragh/$name:$sha"
}
build api api --target runtime
build api-migrate api --target migrate
build admin admin --build-arg NEXT_PUBLIC_API_BASE_URL=https://iraniyaragh.com/api/v1 --build-arg NEXT_PUBLIC_MEDIA_ORIGIN=https://iraniyaragh.com/media/products --build-arg NEXT_PUBLIC_BASE_PATH=/admin
build storefront storefront
build pdf-render-worker pdf
build web web
docker buildx rm "$builder" >/dev/null
build_created=false
mv "$root/isolated.env" "$envfile"
space 2097152
# Re-resolve and validate actual runtime config after build; no build/pull during startup.
compose config --format json > "$root/resolved.json" || fail 'runtime Compose configuration failed'
node "$guard" check "$project" "$sha" "$root" "$root/resolved.json"
if docker network inspect "$network" >/dev/null 2>&1; then fail 'project network already exists'; fi
existing_containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project") || fail 'cannot verify empty project containers'
existing_volumes=$(docker volume ls -q) || fail 'cannot verify empty project volumes'
[[ -z $existing_containers ]] || fail 'project containers already exist'
while IFS= read -r volume; do
  [[ $volume != "${project}_"* ]] || fail 'project volume already exists'
done <<< "$existing_volumes"
configured=true
compose up -d --no-build --pull never postgres redis object-store malware-scanner
[[ $(docker network inspect -f '{{.Internal}}' "$network") == true ]] || fail 'runtime network not internal'
healthy(){ local id status; for _ in {1..100}; do
    id=$(compose ps -q "$1"); status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)
    [[ $status != healthy && $status != running ]] || return 0
    sleep 4
  done; fail "unhealthy or missing service: $1"; }
for service in postgres redis object-store malware-scanner; do
  healthy "$service"
  [[ $(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q "$service")") == healthy ]] || fail "offline dependency health: $service"
done
compose run --rm --no-deps --pull never migrate
# Verify the exact PR base upgrade separately from the clean installation.
base=3166fd1d475591fdc4f63b5d9687a625182007e3
[[ $(git rev-parse "$sha^1") == "$base" ]] || fail 'unexpected migration baseline'
upgrade="${project}_upgrade_test"
compose exec -T postgres createdb --username=iyr --template=template0 "$upgrade"
git archive "$base:apps/api" prisma/schema.prisma prisma/migrations prisma.config.mjs |
  compose run -T --rm --no-deps --pull never migrate sh -ec '
    export DATABASE_URL="${DATABASE_URL%/*}/$1?schema=public"
    dest=$(mktemp -d)
    ln -s "$PWD/node_modules" "$dest/node_modules"
    cd "$dest"
    tar -xf -
    node node_modules/prisma/build/index.js migrate deploy
  ' sh "$upgrade"
compose run -T --rm --no-deps --pull never migrate sh -ec '
  export DATABASE_URL="${DATABASE_URL%/*}/$1?schema=public"
  node node_modules/prisma/build/index.js migrate deploy
' sh "$upgrade"
for target in "$db" "$upgrade"; do
  compose exec -T postgres pg_dump -U iyr -d "$target" --schema-only > "$root/$target.install"
  node "$guard" canonical-schema "$root/$target.install" > "$root/$target.clean"
  compose exec -T postgres psql -U iyr -d "$target" -AtX -v ON_ERROR_STOP=1 -c     'SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name' > "$root/$target.ledger"
done
cmp "$root/$db.clean" "$root/$upgrade.clean"
cmp "$root/$db.ledger" "$root/$upgrade.ledger"
echo 'PG18 main upgrade matches fresh schema and migration checksums.'
# Real existing deterministic CI seed and first-admin core; staging runtime
# remains staging. These commands alone use test + _test guard, not a bypass.
compose run --rm --no-deps --pull never -e NODE_ENV=test -e ALLOW_DATABASE_SEED=true api node prisma/seed.mjs
compose run --rm --no-deps --pull never -e NODE_ENV=test -e ALLOW_DATABASE_SEED=true api node scripts/provision-e2e-staff.mjs
compose up -d --no-build --pull never
for service in postgres redis object-store malware-scanner api storefront admin web media-worker pdf-render-worker; do
  healthy "$service"
  id=$(compose ps -q "$service")
  [[ $(docker inspect -f '{{.RestartCount}}' "$id") == 0 ]] || fail "service restarted: $service"
  if [[ " api storefront admin web " == *" $service "* ]]; then
    [[ $(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id") == healthy ]] || fail "missing/unhealthy image probe: $service"
  fi
  [[ $(docker inspect -f '{{range $name,$value := .NetworkSettings.Networks}}{{$name}}{{end}}' "$id") == "$network" && $(docker inspect -f '{{len .HostConfig.PortBindings}}' "$id") == 0 ]] || fail "published port/other network: $service"
  [[ $(docker inspect -f '{{.Image}}' "$id") == $(docker image inspect -f '{{.Id}}' "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).services[process.argv[2]].image)' "$root/resolved.json" "$service")") ]] || fail "running image mismatch: $service"
done
for service in migrate media-bucket; do
  id=$(compose ps -a -q "$service")
  [[ $(docker inspect -f '{{.State.Status}}:{{.State.ExitCode}}' "$id") == exited:0 ]] || fail "one-shot job did not succeed: $service"
done
# No external address or CA bypass; probe connects to malware-scanner:3310 and web:443 only.
docker run --rm --pull never --network "$network" --dns 127.0.0.1 --read-only --tmpfs /tmp \
  --env-file "$envfile" --mount "type=bind,source=$root/ca.pem,target=/rehearsal/ca.pem,readonly" \
  --mount "type=bind,source=$source/scripts/rehearsal/clamav-probe.mjs,target=/app/clamav-probe.mjs,readonly" \
  --mount "type=bind,source=$source/scripts/rehearsal/staging-probe.mjs,target=/app/staging-probe.mjs,readonly" \
  --entrypoint node "$registry/iranyaragh/api:$sha" /app/staging-probe.mjs
# DB-only restore rehearsal, never production restore scripts. Stop every writer.
compose stop web storefront admin api media-worker pdf-render-worker
sql(){ compose exec -T postgres psql --username=iyr --dbname="$1" -v ON_ERROR_STOP=1 -At; }
for service in web storefront admin api media-worker pdf-render-worker; do
  [[ -z $(compose ps -q "$service") ]] || fail "writer still running: $service"
done
assert_quiescent(){
  [[ $(printf "SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid();\n" | sql "$db") == 0 ]] || fail 'other PostgreSQL client backends remain'
}
[[ $(printf 'SELECT count(*) FROM "Order";\nSELECT count(*) FROM "Payment";\n' | sql "$db") == $'0\n0' ]] || fail 'order/payment rows exist'
assert_quiescent
compose exec -T postgres pg_dump --username=iyr --dbname="$db" --format=custom --no-owner --no-acl > "$root/synthetic.dump"
[[ -s $root/synthetic.dump ]] || fail 'empty dump'
(cd "$root"; sha256sum synthetic.dump > synthetic.dump.sha256; chmod 0400 synthetic.dump synthetic.dump.sha256; sha256sum -c synthetic.dump.sha256)
[[ $(printf "SELECT count(*) FROM pg_database WHERE datname='%s';\n" "$restore" | sql "$db") == 0 ]] || fail 'restore database already exists'
compose exec -T postgres createdb --username=iyr --template=template0 "$restore"
[[ $(printf "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public';\n" | sql "$restore") == 0 ]] || fail 'restore database not empty'
compose exec -T postgres pg_restore --username=iyr --dbname="$restore" --single-transaction --exit-on-error --no-owner --no-acl < "$root/synthetic.dump"
# Full schema-only dumps including ownership and ACL. Raw equality is the
# default; only the exact, independently reproduced PG18 reparse pairs below
# qualify for the additional live semantic/SQL-reparse witness.
for target in "$db" "$restore"; do
  compose exec -T postgres pg_dump --username=iyr --dbname="$target" --schema-only > "$root/$target.schema.sql"
  [[ -s $root/$target.schema.sql ]] || fail 'schema dump empty'
  node "$guard" canonical-schema "$root/$target.schema.sql" > "$root/$target.schema.canonical"
done
if ! cmp "$root/$db.schema.canonical" "$root/$restore.schema.canonical"; then
  node "$guard" schema-mismatch "$root/$db.schema.canonical" "$root/$restore.schema.canonical" > "$root/schema-differences.json"
  cat "$root/schema-differences.json"
  node "$guard" prove-schema-witness > "$root/cast-witness.sql"
  cat > "$root/constraint-catalog.sql" <<'SQL'
BEGIN READ ONLY;
SET LOCAL search_path=pg_catalog;
SELECT jsonb_build_object('schema',n.nspname,'table',rel.relname,'domain',dt.typname,'name',c.conname,'type',c.contype,
 'keys',c.conkey,'foreignKeys',c.confkey,'foreignSchema',fn.nspname,'foreignTable',fr.relname,'indexName',ix.relname,
 'validated',c.convalidated,'enforced',c.conenforced,'deferrable',c.condeferrable,'deferred',c.condeferred,
 'local',c.conislocal,'inheritedCount',c.coninhcount,'noInherit',c.connoinherit,'period',c.conperiod,'definition',pg_get_constraintdef(c.oid,false))::text
FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
LEFT JOIN pg_class rel ON rel.oid=c.conrelid LEFT JOIN pg_type dt ON dt.oid=c.contypid
LEFT JOIN pg_class fr ON fr.oid=c.confrelid LEFT JOIN pg_namespace fn ON fn.oid=fr.relnamespace
LEFT JOIN pg_class ix ON ix.oid=c.conindid
WHERE n.nspname='public'
ORDER BY n.nspname COLLATE "C",coalesce(rel.relname,dt.typname) COLLATE "C",c.conname COLLATE "C",c.contype;
COMMIT;
SQL
  for target in "$db" "$restore"; do
    [[ $(compose exec -T postgres psql --username=iyr --dbname="$target" -qAtX -v ON_ERROR_STOP=1 < "$root/cast-witness.sql") == t ]] || fail 'PG18 typed-array/boolean witness rejected'
    compose exec -T postgres psql --username=iyr --dbname="$target" -qAtX -v ON_ERROR_STOP=1 < "$root/constraint-catalog.sql" > "$root/$target.constraints.jsonl"
  done
  node "$guard" catalog-mismatch "$root/$db.constraints.jsonl" "$root/$restore.constraints.jsonl" > "$root/catalog-differences.json"
  cat "$root/catalog-differences.json"
  node "$guard" prove-schema-pairs "$root/schema-differences.json" "$root/catalog-differences.json" || fail 'unproven PG18 schema or catalog drift'
  # Independent path: execute the source's plain schema-only DDL into an
  # empty database, not the custom data dump or a text normalization.
  proof="${project}_schema_proof_test"
  [[ $(printf "SELECT count(*) FROM pg_database WHERE datname='%s';\n" "$proof" | sql "$db") == 0 ]] || fail 'schema proof database already exists'
  compose exec -T postgres createdb --username=iyr --template=template0 "$proof"
  [[ $(printf "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public';\n" | sql "$proof") == 0 ]] || fail 'schema proof database not empty'
  compose exec -T postgres psql --username=iyr --dbname="$proof" -qX --single-transaction --file=- -v ON_ERROR_STOP=1 < "$root/$db.schema.sql" > "$root/schema-proof.log"
  compose exec -T postgres pg_dump --username=iyr --dbname="$proof" --schema-only > "$root/$proof.schema.sql"
  node "$guard" canonical-schema "$root/$proof.schema.sql" > "$root/$proof.schema.canonical"
  cmp "$root/$proof.schema.canonical" "$root/$restore.schema.canonical" || fail 'independently reparsed schema mismatch'
  compose exec -T postgres psql --username=iyr --dbname="$proof" -qAtX -v ON_ERROR_STOP=1 < "$root/constraint-catalog.sql" > "$root/$proof.constraints.jsonl"
  cmp "$root/$proof.constraints.jsonl" "$root/$restore.constraints.jsonl" || fail 'independently reparsed catalog mismatch'
  [[ $(compose exec -T postgres psql --username=iyr --dbname="$proof" -qAtX -v ON_ERROR_STOP=1 < "$root/cast-witness.sql") == t ]] || fail 'schema proof witness rejected'
  echo 'PG18 exact 34 raw pairs/33 catalog pairs and independent schema reparse passed.'

fi
sha256sum "$root/$db.schema.canonical" | awk '{print "synthetic schema SHA256="$1}'
assert_quiescent
# Compare all public normal tables by exact sorted JSON row hashes; synthetic dataset only.
cat > "$root/fingerprint.sql" <<'SQL'
SELECT format('SELECT %L, count(*), encode(sha256(convert_to(coalesce(string_agg(digest, '''' ORDER BY digest), ''''), ''UTF8'')), ''hex'') FROM (SELECT encode(sha256(convert_to(to_jsonb(t)::text, ''UTF8'')), ''hex'') AS digest FROM %I.%I t) r;',tablename,schemaname,tablename)
FROM pg_tables WHERE schemaname='public' ORDER BY tablename
\gexec
SQL
sql "$db" < "$root/fingerprint.sql" > "$root/source.fingerprint"
sql "$restore" < "$root/fingerprint.sql" > "$root/restore.fingerprint"
[[ -s $root/source.fingerprint ]] && cmp "$root/source.fingerprint" "$root/restore.fingerprint" || fail 'restored DB fingerprint mismatch'
(cd "$root"; sha256sum -c synthetic.dump.sha256)
echo "REHEARSAL_DB_SCHEMA_ROWS_AND_STAFF_PASS sha=$sha; no customer OTP/checkout, no gateway, no production deployment; object backup and browser UX not established."
