#!/usr/bin/env bash
# Sourced by release entry points. Never read either bind's contents.
# The two fingerprints cover the ordered source path and non-secret role
# settings below, each newline terminated. Changing either requires review.
bind_role() {
  local cid=$1 destination=$2 key=$3 expected=$4 source setting value proof
  shift 4
  source=$(docker inspect -f '{{json .Mounts}}' "$cid" |
    jq -er --arg d "$destination" 'select(length==1)|.[0]|
      select(.Type=="bind" and .Destination==$d and .RW==false)|
      .Source|select(startswith("/") and (test("[[:cntrl:]]")|not))') || return 1
  [[ -f $source && ! -L $source && $(realpath -e "$source") == "$source" &&
     $(stat -c '%u:%a' "$source") == 1000:600 ]] || return 1
  local values=("$source")
  for setting in "$@"; do
    value=$(docker inspect -f '{{json .Config.Env}}' "$cid" |
      jq -er --arg k "$setting=" 'map(select(startswith($k)))|select(length==1)|
        .[0]|ltrimstr($k)|select(test("^(true|false|[0-9TZ:.-]+)$"))') || return 1
    values+=("$value")
  done
  proof=$(printf '%s\n' "${values[@]}" | sha256sum) || return 1
  [[ $proof == "$expected  -" ]] || return 1
  local i=0
  for setting in "$key" "$@"; do
    [[ ! -v $setting || ${!setting} == "${values[i]}" ]] || return 1
    export "$setting=${values[i]}"
    i=$((i+1))
  done
}

reviewed_inputs() {
  local file=$1 role_dir project_name api_id worker_id worker_tag hash
  role_dir=$(dirname "$file")
  project_name=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$file")
  [[ $project_name == iranyaragh ]] || return 0
  api_id=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project_name" --filter label=com.docker.compose.service=api)
  worker_id=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$project_name" --filter label=com.docker.compose.service=bale-support-worker)
  [[ $api_id =~ ^[a-f0-9]{64}$ && $worker_id =~ ^[a-f0-9]{64}$ ]] || return 1
  [[ $(sha256sum < "$role_dir/compose.bale-production.yml") == '68809999da95955dda9d5708252274c250812dd236ed56f92e1e20abbf494dea  -' ]] || return 1
  # Worker settings are scoped exclusively to this read-only render.
  (
    bind_role "$worker_id" /run/support-bale/private.json SUPPORT_CHAT_PROD_SECRET_HOST_FILE \
      482ce3e0d8c330fee3771b954470aea11c70e9fdaec6c3bccd9a30c431db739e \
      SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED \
      SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED SUPPORT_CHAT_BALE_POLLING_ENABLED SUPPORT_CHAT_PROD_EXCLUSIVE_BOT SUPPORT_CHAT_PROD_WORKER || exit 1
    worker_tag=$(docker inspect -f '{{.Config.Image}}' "$worker_id") || exit 1
    [[ $worker_tag =~ ^ghcr.io/hordekiller/iranyaragh/api:[0-9a-f]{40}$ ]] || exit 1
    hash=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.config-hash"}}' "$worker_id") || exit 1
    [[ $hash =~ ^[0-9a-f]{64}$ && $(IMAGE_TAG="${worker_tag##*:}" docker compose --env-file "$file" \
      -f "$role_dir/compose.staging.yml" -f "$role_dir/compose.bale-production.yml" --profile bale-production \
      config --hash bale-support-worker) == "bale-support-worker $hash" ]] || exit 1
  ) || return 1
  bind_role "$api_id" /run/bale-panel/panel.json SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE \
    cfe919f1383f79917aa0d96c16816c749f573e1c90635682e62ed6d4210ed15c \
    SUPPORT_CHAT_BALE_PANEL_ENABLED SUPPORT_CHAT_BALE_PANEL_CUTOVER
}
