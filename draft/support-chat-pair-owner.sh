#!/usr/bin/env bash
# Manual staging-only owner-pairing wrapper. It never starts the delivery worker.
set -Eeuo pipefail

root=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if [[ "$(git -C "$root" rev-parse HEAD)" != a37f6bea3de316f76c8900ca31effca3a40547d6 ]]; then
  printf '%s\n' 'Refusing to run from an unverified source checkout.' >&2
  exit 1
fi

export NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT=true
export SUPPORT_CHAT_ENABLED=false SUPPORT_CHAT_BALE_OUTBOX_ENABLED=false SUPPORT_CHAT_BALE_POLLING_ENABLED=false
export SUPPORT_CHAT_STAGING_NETWORK=false SUPPORT_CHAT_STAGING_OWNER_BOT_EXCLUSIVE=false SUPPORT_CHAT_STAGING_PAIR_NETWORK=false
export SUPPORT_CHAT_STAGING_SECRET_FILE="$HOME/.config/iraniyaragh-support-staging/bale.json"
pair="$root/apps/api/dist/src/modules/support-chat/support-chat-staging-pair.js"
runner="$root/apps/api/dist/src/modules/support-chat/support-chat-staging-runner.js"
if [[ ! -f "$pair" || ! -f "$runner" ]]; then
  printf '%s\n' 'Build the isolated API at the verified checkout first (pnpm --filter @iranyaragh/api build).' >&2
  exit 1
fi

if ! node -e 'if (require(process.argv[1]).STAGING_PAIR_REVISION !== "v9-two-operators") process.exit(1)' "$pair"; then
  printf '%s\n' 'Refusing stale compiled pairing command. Build the isolated API and rerun the fake check first.' >&2
  exit 1
fi

case "${1:-}" in
  --fake)
    node "$pair" --fake
    node "$runner" --fake
    ;;
  --check)
    node "$runner" --check-secret
    ;;
  --pair-owner)
    if [[ ! -t 0 || ! -t 1 ]]; then
      printf '%s\n' 'Pairing requires your private interactive terminal, not chat, logs or automated execution.' >&2
      exit 1
    fi
    if [[ -e "$SUPPORT_CHAT_STAGING_SECRET_FILE" || -L "$SUPPORT_CHAT_STAGING_SECRET_FILE" ]]; then
      printf '%s\n' 'An entry exists. Use --check or the approved secret rotation process.' >&2
      exit 1
    fi
    # The user knowingly creates only this local owner-only file/dir at runtime.
    install -d -m 700 "$(dirname "$SUPPORT_CHAT_STAGING_SECRET_FILE")"
    export SUPPORT_CHAT_STAGING_PAIR_NETWORK=true
    python3 -c 'import getpass,sys; v=getpass.getpass("Owner-confirmed bot token (hidden): "); sys.stdout.write(v)' |
      node "$pair" --staging-pair Iraniyaragh_bot
    ;;
  *)
    printf '%s\n' 'Use --fake (no network), --check (local permissions only), or --pair-owner (private terminal; read-only provider verification).'
    ;;
esac
