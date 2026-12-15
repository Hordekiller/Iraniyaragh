# Iranian Yaragh support chat staging runner

Status: this branch adds the explicit runner. The isolated development checkout can run the fake fixture and disposable database tests. No persistent staging runner, separate staging bot, paired operators, secret, real provider transport, or public webhook is provisioned. Do not send the owner token in chat or run real mode on the website host.

## Build and prove default safe behavior

    pnpm --filter @iranyaragh/api build
    RUNNER=apps/api/dist/src/modules/support-chat/support-chat-staging-runner.js
    node "$RUNNER" --fake
    NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true node "$RUNNER" --fake
    bash draft/support-chat-combined-smoke.sh

First invocation must refuse; second uses only injected local fake responses and no credentials. The separate DB smoke uses a local cached image, synthetic data and a Unix socket with all external networking disabled.

## Secret entry and operator pairing, for explicitly approved staging only

1. On a dedicated isolated staging account, prefer a separate private staging bot in Bale BotFather. The exact owner-confirmed Iraniyaragh_bot is rejected by default; an explicit owner-bot exception is available for this private synthetic pilot only. Initially share only its public username; keep the token for local hidden intake. The intended staging operator should start a private bot conversation. Do not copy test or live customer records. A fresh bot avoids filling the first 100-result read-only batch with older updates.

2. Build the pairing CLI and perform the fake check before using any token. Pairing is separately opted in and read-only with respect to Bale: verifies getMe against the exact staging handle, rejects an existing webhook rather than changing it, and polls with offset zero (does not acknowledge or discard provider updates). It never sends a message. Operator 1 and operator 2 each send their own one-time challenge from their separate private Bale accounts. The timer allows up to two minutes for each challenge and a separate minute for each local numeric confirmation. The terminal writes one atomic owner-only file only after both confirm. The human running the terminal verifies the matching private chat and explicitly confirms each numeric ID pair within its separate one-minute confirmation window. This writes the owner-only file once without overwrite.

    PAIR=apps/api/dist/src/modules/support-chat/support-chat-staging-pair.js
    NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true node "$PAIR" --fake

   After separately approved staging provisioning, run the following in a private local terminal. Use the exact expected username without @. For the owner-selected Iraniyaragh_bot private pilot, add SUPPORT_CHAT_STAGING_ALLOW_OWNER_BOT=true to the pairing and shape-check environment; this doesn't authorize a delivery worker. The token prompt is hidden and enters via a private process pipe, not arguments, chat, shell history, screenshots, environment, URLs written by the operator, or clipboard logging.

    install -d -m 700 "$HOME/.config/iraniyaragh-support-staging"
    set -o pipefail
    python3 -c 'import getpass,sys; sys.stdout.write(getpass.getpass("Staging bot token (hidden): "))' |
      NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true SUPPORT_CHAT_STAGING_PAIR_NETWORK=true \
      SUPPORT_CHAT_STAGING_SECRET_FILE="$HOME/.config/iraniyaragh-support-staging/bale.json" \
      node "$PAIR" --staging-pair SyntheticStage_bot

   When the random challenge appears, send that challenge only, not the token, directly to the staging bot in the private chat from the currently requested verified operator account. Do not forward the challenge or send it to a public/group chat. Check both numeric IDs and type the requested CONFIRM command in the same private terminal only if the binding matches the approved operator. Decline mismatches and start a fresh challenge. No customer-facing messages or worker polling are enabled by pairing. If the first 100-event offset-0 batch is full and does not contain the challenge, the pairing reports the blockage, does not acknowledge, delete or purge any update, and stops without pairing.

    NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true \
      SUPPORT_CHAT_STAGING_SECRET_FILE="$HOME/.config/iraniyaragh-support-staging/bale.json" \
      node "$RUNNER" --check-secret

   The shape/permissions check makes no network request. It rejects symlinks, non-0600 permissions and non-owner ownership. The owner-confirmed username requires the same added staging opt-in for the shape check. If replacing a staging token use the approved secret rotation process; pairing refuses overwrite.

3. For the owner-selected bot, do not start a cursor-advancing worker until the owner confirms the bot is not used by another integration or poller and explicitly approves exclusive use. An empty webhook only rules out webhook registration; it does not prove there is no other polling consumer. Even after pairing, the owner bot worker requires a separate SUPPORT_CHAT_STAGING_OWNER_BOT_EXCLUSIVE=true flag in addition to the owner-handle flag. Real mode, when separately authorized, additionally requires an isolated loopback database named iraniyaragh_support_stage, a restricted dedicated worker with all opt-ins below, plus locked-down network/URL-redacted logging. Seed only fictional chat data. This establishes no automatic worker, cron, deployment, or public webhook. Runner verifies exact bot ID/username and an empty webhook using official APIs before sending or polling. Do not modify a pre-existing webhook to make the check pass without separate authorization.

    NODE_ENV=staging SUPPORT_CHAT_STAGING_RUNNER=true SUPPORT_CHAT_STAGING_NETWORK=true \
      SUPPORT_CHAT_ENABLED=true SUPPORT_CHAT_BALE_OUTBOX_ENABLED=true SUPPORT_CHAT_BALE_POLLING_ENABLED=true \
      SUPPORT_CHAT_STAGING_SECRET_FILE="$HOME/.config/iraniyaragh-support-staging/bale.json" \
      node "$RUNNER" --staging-network

   DATABASE_URL must already come from a secure dedicated staging configuration, not the production checkout. It is not printed. The outbound transport rejects customer text even if the historical forwarding flag is set. The callable worker runs at most 80 cycles/30 minutes, backs off on errors, aborts requests on SIGTERM/SIGINT, and does not retry unknown outbound delivery. The storefront does not have a consent control and never opts in. Do not keep a dedicated provider test queue shared with other processes.

## Browser fixture

With dependencies installed and no existing process on port 4141, start a loopback-only storefront in one terminal:

    cd apps/web
    APP_ENVIRONMENT=test NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_FIXTURE_AUTH=true \
      NEXT_PUBLIC_FIXTURE_CATALOG=true NEXT_PUBLIC_SUPPORT_CHAT_PREVIEW=true \
      NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:4141 \
      pnpm exec next dev --webpack --hostname 127.0.0.1 --port 4141

From the repository root, run draft/support-chat-browser-fixture.mjs with Playwright available via PLAYWRIGHT_MODULE if needed. The test only uses the repository's synthetic OTP fixture and intercepted loopback support API responses; it declines analytics and fails on external browser requests. Stop the local test server afterward. End-to-end real staged auth/HTTP route against the API, authenticated staff, separate provider canary, backup and deployment sign-off are still release gates.

## Exact owner bot wrapper

From the exact isolated draft checkout, run bash draft/support-chat-pair-owner.sh --fake for no-network rehearsal. Once the owner has agreed to the private provider verification, they can knowingly run bash draft/support-chat-pair-owner.sh --pair-owner in their own private interactive ThinkPad terminal; no bot token is supplied through this conversation. The wrapper only arms read-only pairing to the exact Iraniyaragh_bot; all delivery/cursor and website flags remain explicitly false. It creates the 0700 local secret directory only during the owner-operated pairing command if needed. Use bash draft/support-chat-pair-owner.sh --check after a successful pairing; that just validates the local file shape and permissions and makes no network request. No persistent staging venue is implied by these commands.

V9 keeps operators independent of website admin accounts: their two private Bale sender/chat identities are the allowlist. Website staff fallback remains separately gated by MFA, staff permissions and the configured single website operator. For this checkbox-free version, both Bale operators get only the generic notice. The notice includes only a random opaque reference. Both separately provisioned MFA staff readers can paste it into the authenticated staff queue; they must independently possess the existing read permission. Never share staff accounts or auto-grant website access from a Bale pairing. Two distinct durable recipient records are derived atomically; provider message IDs may repeat across private chats but mapping includes sender and chat, so they cannot cross-route.
