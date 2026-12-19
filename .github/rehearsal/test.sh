#!/usr/bin/env bash
set -Eeuo pipefail
trap 'echo "Failure at line $LINENO" >&2' ERR
umask 077
plugins=${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins
mkdir -p "$plugins"
curl --proto '=https' --proto-redir '=https' --retry 3 -fsSL https://github.com/docker/compose/releases/download/v5.5.1/docker-compose-linux-x86_64 -o "$RUNNER_TEMP/compose"
echo "db1889184726840f75c4f9c001048430d4f25b3be3cb084d3ddd762bc0aed576  $RUNNER_TEMP/compose" | sha256sum -c -
install -m 755 "$RUNNER_TEMP/compose" "$plugins/docker-compose"
docker compose version
[[ $(docker compose version --short) == *5.5.1 ]]
old=f3a597785732b7f61d5759ac6807b5ef30d5642c
new=05327d38bf7346079342134a058a2b11a372f1dc
git diff --exit-code --quiet "$old" "$new" -- apps/api/prisma infrastructure/docker/compose.bale-{panel,production}.yml
dir=$PWD/infrastructure/docker
# Restrict the production project name to a new hosted VM and Docker daemon.
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   -z ${DOCKER_HOST:-} && $(docker context show) == default &&
   $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix:///var/run/docker.sock &&
   ! -e /opt/iranyaragh && -z $(docker ps -aq) && -z $(docker volume ls -q) &&
   -z $(docker network ls --filter name=iranyaragh -q) ]]
# Create under private TMPDIR to avoid inherited hosted /opt default ACLs.
private=$(mktemp -d)
sudo mv -T "$private" /opt/iranyaragh
sudo chmod 00700 /opt/iranyaragh
sudo chown "$(id -u):$(id -g)" /opt/iranyaragh
(umask 077; mkdir /opt/iranyaragh/proof; stat -c "Snapshot probe %u:%a" /opt/iranyaragh/proof; [[ $(stat -c %a /opt/iranyaragh/proof) == 700 ]]; rmdir /opt/iranyaragh/proof)
project=iranyaragh
root=$(mktemp -d)
mkdir "$root"/{tls,acme}
envfile=$dir/.env.staging
cp "$dir/.env.staging.example" "$envfile"
sed -i -E "/^(COMPOSE_PROJECT_NAME|HTTP_PORT|HTTPS_PORT|TLS_DIR|ACME_WEBROOT_DIR|REDIS_URL|REDIS_PASSWORD|POSTGRES_PASSWORD|AUTH_HASH_SECRET|JWT_ACCESS_SECRET|AUTH_TOTP_ENCRYPTION_KEY|OBJECT_STORAGE_ACCESS_KEY|OBJECT_STORAGE_SECRET_KEY)=/d" "$envfile"
redis=$(openssl rand -hex 24)
cat >> "$envfile" <<ENV
COMPOSE_PROJECT_NAME=$project
HTTP_PORT=80
HTTPS_PORT=443
TLS_DIR=$root/tls
ACME_WEBROOT_DIR=$root/acme
PDF_SECCOMP_PROFILE=$dir/chromium-seccomp.json
REDIS_PASSWORD=$redis
REDIS_URL=redis://:$redis@redis:6379
POSTGRES_PASSWORD=$(openssl rand -hex 24)
AUTH_HASH_SECRET=$(openssl rand -hex 32)
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
AUTH_TOTP_ENCRYPTION_KEY=$(openssl rand -hex 32)
OBJECT_STORAGE_ACCESS_KEY=$(openssl rand -hex 10)
OBJECT_STORAGE_SECRET_KEY=$(openssl rand -hex 32)
SUPPORT_CHAT_ENABLED=true
SUPPORT_CHAT_CONTACT_REQUIRED=true
SUPPORT_CHAT_BALE_OPERATOR_COORDINATION=true
SUPPORT_CHAT_BALE_OUTBOX_ENABLED=true
IMAGE_TAG=$old
ENV
host=iraniyaragh.com
openssl req -x509 -newkey rsa:2048 -nodes -subj "/CN=$host" -addext "subjectAltName=DNS:$host" -days 1 -keyout "$root/tls/privkey.pem" -out "$root/tls/fullchain.pem" 2>/dev/null
chmod 755 "$root/tls" "$root/acme"
chmod 644 "$root/tls/"*.pem
jq -n --arg key "$(openssl rand -hex 32)" '{botUsername:"Iraniyaragh_bot",verificationKeyHex:$key,operators:[{senderId:"11",chatId:"12"},{senderId:"21",chatId:"22"}]}' > "$root/panel.json"
echo '{}' > "$root/worker.json"
sudo chown 1000:1000 "$root/"*.json
export SUPPORT_CHAT_ENABLED=true SUPPORT_CHAT_CONTACT_REQUIRED=true SUPPORT_CHAT_BALE_OPERATOR_COORDINATION=true SUPPORT_CHAT_BALE_OUTBOX_ENABLED=true
export SUPPORT_CHAT_BALE_PANEL_ENABLED=true SUPPORT_CHAT_BALE_PANEL_CUTOVER=2025-01-01T00:00:00.000Z
export SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE="$root/panel.json" SUPPORT_CHAT_PROD_SECRET_HOST_FILE="$root/worker.json"
export COMPOSE_REMOVE_ORPHANS=false
for sha in "$old" "$new"; do
  git show "$sha:infrastructure/docker/compose.staging.yml" > "$root/$sha.yml"
  sed -i 's/${HTTP_PORT:-80}:80/127.0.0.1:18080:80/;s/${HTTPS_PORT:-443}:443/127.0.0.1:18443:443/' "$root/$sha.yml"
  cat >> "$root/$sha.yml" <<'YAML'

networks:
  default:
    internal: true
YAML
  sed -i '/^      FRESHCLAM_CHECKS:/a\      CLAMAV_NO_FRESHCLAMD: "true"' "$root/$sha.yml"
  jq -er --arg sha "$sha" -f scripts/deploy/release-images.jq ".github/rehearsal/$sha.json" > "$root/$sha.pins"
done
base() { docker compose -p "$project" --project-directory "$dir" --env-file "$envfile" -f "$root/$IMAGE_TAG.yml" "$@"; }
app() { base -f "$dir/compose.bale-panel.yml" -f "$root/$IMAGE_TAG.pins" "$@"; }
worker() { IMAGE_TAG="$old" base -f "$dir/compose.bale-production.yml" --profile bale-production "$@"; }
export IMAGE_TAG=$old
services=(api admin storefront web media-worker pdf-render-worker)
protected=(postgres redis object-store malware-scanner bale-support-worker)
id() { docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$1"; }
cleanup() {
  code=$?
  trap - ERR
  set +e
  if ((code)); then
    docker ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}} {{.Status}}'
    for service in migrate api media-bucket media-worker pdf-render-worker web admin storefront object-store malware-scanner; do
      cid=$(id "$service")
      if [[ -n $cid ]]; then
        echo "diagnostic $service"
        docker logs --tail 100 "$cid" 2>&1 | grep -Ei 'error|failed|fatal|exception|invalid|denied|not found|cannot|refused|P[0-9]{4}' | sed -E 's#(https?|postgresql|redis)://[^ ]+#URL#g;s/[A-Za-z0-9_=-]{20,}/[redacted]/g' | cut -c1-180 | tail -5
      fi
    done
  fi
  app down --volumes --timeout 5 >/dev/null 2>&1
  docker ps -aq --filter "label=com.docker.compose.project=$project" | xargs -r docker rm -f >/dev/null
  docker network rm "${project}_default" >/dev/null 2>&1
  exit "$code"
}
trap cleanup EXIT
# Read the published linux/amd64 layer descriptors, never image contents.
capacity_layers() {
  local refs=$1 out=$2 ref index platform
  : > "$out"
  while read -r ref; do
    index=$(docker buildx imagetools inspect --raw "$ref")
    if jq -e '(.layers|type)=="array" and (.layers|length)>0' <<< "$index" >/dev/null; then
      jq -er '.layers[] | [.digest,.size] | @tsv' <<< "$index" >> "$out"
      continue
    fi
    platform=$(jq -er '.manifests | map(select(.platform.os=="linux" and .platform.architecture=="amd64"))|select(length==1)|.[0].digest' <<< "$index")
    docker buildx imagetools inspect --raw "${ref%@*}@$platform" |
      jq -er '.layers[] | [.digest,.size] | @tsv' >> "$out"
  done < "$refs"
  LC_ALL=C sort -u -o "$out" "$out"
  awk '{s+=$2} END{printf "CAPACITY compressed %s %.0f bytes\n",FILENAME,s}' "$out"
}
for version in "$old" "$new"; do
  jq -er '.services[].image' "$root/$version.pins" | sort -u > "$root/$version.refs"
  capacity_layers "$root/$version.refs" "$root/$version.layers"
done
LC_ALL=C comm -13 "$root/$old.layers" "$root/$new.layers" | awk '{s+=$2} END{printf "CAPACITY candidate missing compressed %.0f bytes\n",s}'
docker info -f 'CAPACITY storage {{.Driver}} {{json .DriverStatus}}'
store_path=$(docker info -f '{{.DockerRootDir}}')
free_bytes(){ df -B1 --output=avail "$store_path" | tail -1 | tr -d ' '; }
start_sample(){
  initial=$(free_bytes)
  (while true; do free_bytes; sleep 0.5; done) > "$root/samples" &
  sampler=$!
}
stop_sample(){
  kill "$sampler" || true
  wait "$sampler" || true
  low=$(awk -v n="$initial" '$1<n{n=$1} END{print n}' "$root/samples")
  echo "CAPACITY $1 peak=$((initial-low)) net=$((initial-$(free_bytes)))"
}
for sha in "$old" "$new"; do
  start_sample
  echo "::group::Pull $sha"
  IMAGE_TAG="$sha" app config --format json | jq -e '(.networks.default.internal==true) and ([.services[].ports[]?.host_ip]|unique==["127.0.0.1"])' >/dev/null
  IMAGE_TAG="$sha" app config --images | sort -u | xargs -P 3 -n 1 docker pull --quiet
  echo "::endgroup::"
  stop_sample "$sha"
  xargs docker image inspect -f '{{.Size}}' < "$root/$sha.refs" | awk '{s+=$1} END{printf "CAPACITY summed engine image sizes %.0f bytes\n",s}'
  if [[ $sha == "$old" ]]; then
    start_sample
    restore_image=postgres:18-alpine@sha256:d3e1620b530c944afa6e887d22eb899824da68e19c52024bf98f5220c88a65b2
    docker pull --quiet "$restore_image"
    docker image inspect -f 'CAPACITY restore postgres engine size {{.Size}}' "$restore_image"
    stop_sample restore-postgres
  fi
done
# Use an isolated Git fixture for the unchanged PR scripts. These commit
# identities refer only to the network-isolated Compose copies, never a
# deployed release. Local aliases are derived from the verified digests.
source_dir=$dir
source_root=$PWD
mkdir -p "/opt/iranyaragh/infrastructure/docker" "/opt/iranyaragh/scripts/deploy"
dir=/opt/iranyaragh/infrastructure/docker
cp "$source_dir"/compose.bale-{production,panel}.yml "$dir/"
cp "$source_root"/.github/rehearsal/{remote,deploy,rollback,remote-rollback-docker-test,backup-image,backup-postgres,verify-backup,panel-inputs,legacy-recovery,panel-topology,release-topology,application-release,verify-recovered}.sh "/opt/iranyaragh/scripts/deploy/"
cp "$envfile" "$dir/.env.staging"
envfile=$dir/.env.staging

cd "/opt/iranyaragh"
git init -q
git config user.name 'Isolated Docker fixture'
git config user.email 'test@example.invalid'
# The only substitutions in the reviewed role loader are the two synthetic
# bind reference fingerprints. Never install these files on a real host.
api_fixture=$(printf '%s\n' "$root/panel.json" true 2025-01-01T00:00:00.000Z | sha256sum)
worker_fixture=$(printf '%s\n' "$root/worker.json" 2025-01-01T00:00:00.000Z false false false false false | sha256sum)
sed -i "s/cfe919f1383f79917aa0d96c16816c749f573e1c90635682e62ed6d4210ed15c/${api_fixture%% *}/;s/482ce3e0d8c330fee3771b954470aea11c70e9fdaec6c3bccd9a30c431db739e/${worker_fixture%% *}/" scripts/deploy/panel-inputs.sh
git branch -M main
git remote add origin .
printf '%s\n' 'infrastructure/docker/.env.staging' 'infrastructure/docker/.operation.lock' 'infrastructure/docker/backups/' 'infrastructure/docker/releases/' > .git/info/exclude
cp "$source_root/scripts/deploy/release-images.jq" scripts/deploy/
dbref="local/$project/database:fixture"
docker image tag postgres:18-alpine "$dbref"
old_release=$old
new_release=$new
for release in "$old_release" "$new_release"; do
  cp "$root/$release.yml" "$dir/compose.staging.yml"
  sed -i "s|image: postgres:18-alpine|image: $dbref|" "$dir/compose.staging.yml"
  git add infrastructure/docker/compose.*.yml scripts/deploy
  git commit -qm 'Isolated Compose fixture'
  tag=$(git rev-parse HEAD)
  cp "$root/$release.pins" "$root/$tag.pins"
  if [[ $release == "$old_release" ]]; then
    old=$tag
    while read -r ref; do
      image=${ref%@*}
      docker image tag "$ref" "ghcr.io/hordekiller/iranyaragh/${image##*/}:$tag"
    done < <(jq -r '.services[].image' "$root/$tag.pins" | sort -u)
  else
    new=$tag
  fi
done
git update-ref refs/remotes/origin/main "$new"
mkdir -p "$dir/releases"
cp "$root/$new.pins" "$dir/releases/$new.yml"
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$old/" "$envfile"
git show "$old:infrastructure/docker/compose.staging.yml" > "$dir/compose.staging.yml"
base() { docker compose -p "$project" --project-directory "$dir" --env-file "$envfile" -f "$dir/compose.staging.yml" "$@"; }
app() {
  local pins=()
  if [[ $IMAGE_TAG == "$new" ]]; then pins=(-f "$dir/releases/$new.yml"); fi
  base -f "$dir/compose.bale-panel.yml" "${pins[@]}" "$@"
}
guard() { sudo scripts/deploy/release-topology.sh "$envfile" "$dir/compose.staging.yml" "$new" "$dir/releases/$new.yml"; }
recover() { sudo scripts/deploy/legacy-recovery.sh "$1" "$old" "$new" "$project"; }
export IMAGE_TAG=$old
protected_state() {
  for svc in "${protected[@]}"; do
    cid=$(id "$svc")
    [[ $cid =~ ^[a-f0-9]{64}$ ]]
    docker inspect -f '{{.Id}} {{.State.Running}} {{.State.StartedAt}} {{.RestartCount}}' "$cid" | grep ' true '
  done
}
integration() {
  docker inspect "$(id api)" | jq -ceS '.[0] | [.Config.Env[]|select(startswith("SUPPORT_CHAT_"))] as $vars |
    select(($vars|index("SUPPORT_CHAT_BALE_PANEL_ENABLED=true")) and (.Mounts|map(select(.Destination=="/run/bale-panel/panel.json" and .RW==false))|length==1) and (.Mounts|all(.Destination!="/run/support-bale/private.json"))) |
    [($vars|sort),.Mounts[]|.]' | sha256sum
}
probe() {
  echo "Probing $IMAGE_TAG"
  [[ $(docker network inspect "${project}_default" -f '{{.Internal}}') == true ]]
  for svc in "${services[@]}"; do
    ref=$(jq -er --arg s "$svc" '.services[$s].image' "$root/$IMAGE_TAG.pins")
    [[ $(docker inspect -f '{{.Image}}' "$(id "$svc")") == "$(docker image inspect -f '{{.Id}}' "$ref")" ]]
  done
  app exec -T api node -e 'require("./dist/src/modules/support-chat/bale-operator-init.js").readPanelConfig({...process.env,NODE_ENV:"production"}).then(config=>{if(!config)process.exit(1)})'
  echo 'synthetic panel verifier accepted'
  [[ $(integration) == "$settings" && $(protected_state) == "$baseline" ]]
  echo 'protected service continuity and API settings matched'
  pid=$(docker inspect -f '{{.State.Pid}}' "$(id web)")
  [[ $pid =~ ^[1-9][0-9]+$ ]]
  for path in /nginx-health /api/v1/health/ready / /robots.txt /sitemap.xml /admin/ /admin/login; do
    status=$(sudo nsenter -t "$pid" -n -- curl --noproxy '*' --retry 4 --max-time 30 --cacert "$root/tls/fullchain.pem" --resolve "$host:443:127.0.0.1" -sS -o /dev/null -w '%{http_code}' "https://$host:443$path")
    echo "$path $status"
    if [[ $path == /admin/ ]]; then [[ $status == 301 ]]; else [[ $status == 200 ]]; fi
  done
  [[ $(sudo nsenter -t "$pid" -n -- curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:80/) == 301 ]]
  echo 'HTTP redirect 301'
}
ready() {
  for _ in $(seq 1 90); do
    ok=1
    for service in "${services[@]}"; do
      status=$(docker inspect -f '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$(id "$service")")
      case "$service" in
        media-worker|pdf-render-worker) [[ $status == running: || $status == running:healthy ]] || ok=0 ;;
        *) [[ $status == running:healthy ]] || ok=0 ;;
      esac
    done
    if ((ok)); then return 0; fi
    sleep 3
  done
  return 1
}
start() {
  echo "Starting $IMAGE_TAG"
  app up -d --pull never --wait --wait-timeout 360 postgres redis object-store malware-scanner
  app run --rm --no-deps migrate
  app up -d --pull never "${services[@]}"
  ready
  for job in migrate media-bucket; do [[ $(docker inspect -f '{{.State.ExitCode}}' "$(id "$job")") == 0 ]]; done
}
start
# Give only the disposable worker an inert entrypoint. No image is published.
worker_sha=$(openssl rand -hex 20)
worker_ref=ghcr.io/hordekiller/iranyaragh/api:$worker_sha
inert=$(docker create --network none "$(jq -r .services.api.image "$root/$old.pins")")
docker commit --change 'ENTRYPOINT ["node","-e","setInterval(()=>{},60000)","--"]' "$inert" "$worker_ref" >/dev/null
docker rm "$inert"
SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER=2025-01-01T00:00:00.000Z IMAGE_TAG="$worker_sha" base -f "$dir/compose.bale-production.yml" --profile bale-production up -d --pull never --no-deps bale-support-worker
unset SUPPORT_CHAT_PROD_SECRET_HOST_FILE

git show "$new:infrastructure/docker/compose.staging.yml" > "$dir/compose.staging.yml"
echo 'Compose dependency expansion and role reconstruction'
source scripts/deploy/panel-inputs.sh
source scripts/deploy/backup-image.sh
compose() { base "$@"; }
[[ $(compose config --images api | wc -l) -gt 1 ]]
identity=$(backup_identity)
[[ ${identity#* } == "$(docker inspect -f '{{.Image}}' "$(id api)")" ]]
ref=$(compose config --format json | jq -er '.services.api.image')
docker image tag postgres:18-alpine "$ref"
if backup_identity; then exit 1; fi
docker image tag "${identity#* }" "$ref"
[[ $(backup_identity) == "$identity" ]]
panel_proof=$(printf '%s\n' "$root/panel.json" true 2025-01-01T00:00:00.000Z | sha256sum | cut -d' ' -f1)
unset SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE SUPPORT_CHAT_BALE_PANEL_ENABLED SUPPORT_CHAT_BALE_PANEL_CUTOVER
panel_bind() {
  bind_role "$(id api)" /run/bale-panel/panel.json SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE "$1" \
    SUPPORT_CHAT_BALE_PANEL_ENABLED SUPPORT_CHAT_BALE_PANEL_CUTOVER
}
if panel_bind "$(printf '%064d' 0)"; then exit 1; fi
if (SUPPORT_CHAT_BALE_PANEL_ENABLED=false; panel_bind "$panel_proof"); then exit 1; fi
panel_bind "$panel_proof"
[[ $(app config --hash api) == "api $(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$(id api)")" ]]
echo 'PASS role metadata, healthy API selection and dependency rejection'
before_backup=$(protected_state)
sudo install -D -m 755 "$RUNNER_TEMP/compose" /root/.docker/cli-plugins/docker-compose
sudo docker compose version
start_sample
sudo bash scripts/deploy/backup-postgres.sh
stop_sample synthetic-restore
[[ $(protected_state) == "$before_backup" ]]
echo 'PASS synthetic database and media backup and isolated restore'
echo 'Checking approved panel topology and capturing previous images'
recover capture
sudo stat -c "Private fixture snapshot ownership %u:%a" "$dir/releases/recovery-$project-$old-$new"
recover check
continuity=$(guard)
baseline=$(protected_state)
settings=$(integration)
probe
forward() {
  for phase in pull migrate start; do
    [[ $(guard) == "$continuity" ]]
    scripts/deploy/application-release.sh "$phase" "$envfile" "$dir/compose.staging.yml" "$new" "$dir/releases/$new.yml" "$dir/compose.bale-panel.yml"
    [[ $(protected_state) == "$baseline" ]]
  done
  ready
  [[ $(guard) == "$continuity" ]]
}
export IMAGE_TAG=$new
echo 'Forward with missing local database tag'
docker image rm "$dbref"
forward
if docker image inspect "$dbref" >/dev/null 2>&1; then exit 1; fi
probe
echo 'Injecting isolated API failure'
app stop -t 8 api
[[ $(docker inspect -f '{{.State.Running}}' "$(id api)") == false ]]
migration=$(id migrate)
export IMAGE_TAG=$old
recover restore
recover check
[[ $(id migrate) == "$migration" ]]
probe
echo 'Check recovery evidence before another signed candidate attempt'
[[ $(guard) == "$continuity" ]]
snapshot="$dir/releases/recovery-$project-$old-$new"
sudo cat "$snapshot/api" > "$root/good-api"
echo wrong | sudo tee "$snapshot/api" >/dev/null
if guard >/dev/null; then exit 1; fi
sudo tee "$snapshot/api" < "$root/good-api" >/dev/null
api_ref=$(docker inspect -f '{{.Config.Image}}' "$(id api)")
api_id=$(docker inspect -f '{{.Image}}' "$(id api)")
docker image tag postgres:18-alpine "$api_ref"
if guard >/dev/null; then exit 1; fi
docker image tag "$api_id" "$api_ref"
echo 'Retry with local database tag pointing at a different image'
docker image tag "$api_id" "$dbref"
export IMAGE_TAG=$new
# Use a real curl inside the internal network. The VM cannot reach
# internal-only container ports directly. Do not route any traffic outside.
mkdir "$root/bin"
cat > "$root/bin/curl" <<'CURL'
#!/bin/bash
set -eu
pid=$(docker inspect -f '{{.State.Pid}}' "$(docker ps -q --filter label=com.docker.compose.project=iranyaragh --filter label=com.docker.compose.service=web)")
exec nsenter -t "$pid" -n -- /usr/bin/curl --noproxy '*' "$@"
CURL
chmod 755 "$root/bin/curl"
remote() {
  sudo env -i HOME=/root SUDO_UID="$(/usr/bin/id -u)" PATH="$root/bin:/usr/local/bin:/usr/bin:/bin" \
    CURL_CA_BUNDLE="$root/tls/fullchain.pem" DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME/.docker}" \
    bash -s -- "$@" < scripts/deploy/remote.sh
}
fixture_deploy() {
  local sha=$1 data
  # Synthetic Git commits reference the same already checked candidate digests.
  # Only a real successful deploy in this fixture can create its local marker.
  data=$(jq -c --arg sha "$sha" '.sha=$sha' "$source_root/.github/rehearsal/$new_release.json" | base64 -w0)
  remote deploy "$sha" "$data"
  sudo chown "$(/usr/bin/id -u):$(/usr/bin/id -g)" "$envfile" "$dir/releases/$sha.yml"
  [[ -f "$dir/releases/$sha.yml.deployed" && $(protected_state) == "$baseline" ]]
}
fixture_deploy "$new"
probe
[[ $(docker image inspect -f '{{.Id}}' "$dbref") == "$api_id" ]]
echo 'PASS recovery evidence, missing and changed database tags, retry and protected continuity'
sudo env SUDO_UID="$(/usr/bin/id -u)" git -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm 'Second disposable release'
next=$(git rev-parse HEAD)
fixture_deploy "$next"
source scripts/deploy/remote-rollback-docker-test.sh
sudo chown "$(/usr/bin/id -u):$(/usr/bin/id -g)" "$envfile"
probe
