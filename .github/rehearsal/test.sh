#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
old=f3a597785732b7f61d5759ac6807b5ef30d5642c
new=05327d38bf7346079342134a058a2b11a372f1dc
git diff --exit-code --quiet "$old" "$new" -- apps/api/prisma infrastructure/docker/compose.bale-{panel,production}.yml
dir=$PWD/infrastructure/docker
project=iytest${GITHUB_RUN_ID}a${GITHUB_RUN_ATTEMPT}
root=$(mktemp -d)
mkdir "$root"/{tls,acme}
envfile=$dir/.env.staging
cp "$dir/.env.staging.example" "$envfile"
sed -i -E "/^(COMPOSE_PROJECT_NAME|HTTP_PORT|HTTPS_PORT|TLS_DIR|ACME_WEBROOT_DIR|REDIS_URL|REDIS_PASSWORD|POSTGRES_PASSWORD|AUTH_HASH_SECRET|JWT_ACCESS_SECRET|AUTH_TOTP_ENCRYPTION_KEY|OBJECT_STORAGE_ACCESS_KEY|OBJECT_STORAGE_SECRET_KEY)=/d" "$envfile"
redis=$(openssl rand -hex 24)
cat >> "$envfile" <<ENV
COMPOSE_PROJECT_NAME=$project
HTTP_PORT=127.0.0.1:18080
HTTPS_PORT=127.0.0.1:18443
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
for sha in "$old" "$new"; do
  echo "::group::Pull $sha"
  IMAGE_TAG="$sha" app config --format json | jq -e '(.networks.default.internal==true) and ([.services[].ports[]?.host_ip]|unique==["127.0.0.1"])' >/dev/null
  IMAGE_TAG="$sha" app config --images | sort -u | xargs -P 3 -n 1 docker pull --quiet
  echo "::endgroup::"
done
oldapi=$(jq -r .services.api.image "$root/$old.pins")
docker image tag "$oldapi" "ghcr.io/hordekiller/iranyaragh/api:$old"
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
  for path in /nginx-health /api/v1/health/ready / /robots.txt /sitemap.xml /admin/; do
    status=$(curl --noproxy '*' --retry 4 --max-time 30 --cacert "$root/tls/fullchain.pem" --resolve "$host:18443:127.0.0.1" -sS -o /dev/null -w '%{http_code}' "https://$host:18443$path")
    echo "$path $status"
    [[ $status == 200 ]]
  done
  [[ $(curl --noproxy '*' -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/) == 301 ]]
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
worker run -d --no-deps --pull never bale-support-worker node -e "setInterval(()=>{},60000)"
baseline=$(protected_state)
settings=$(integration)
probe
export IMAGE_TAG=$new
start
probe
echo 'Injecting isolated API failure'
app stop -t 8 api
[[ $(docker inspect -f '{{.State.Running}}' "$(id api)") == false ]]
migration=$(id migrate)
export IMAGE_TAG=$old
app up -d --no-deps --no-build --pull never "${services[@]}"
ready
[[ $(id migrate) == "$migration" ]]
probe
echo 'PASS exact release transition and application-only recovery'
