# Bale production worker — separate commissioning
The base Compose deployment never starts this service. The optional
`infrastructure/docker/compose.bale-production.yml` overlay requires the
`bale-production` profile, explicit worker flags, and an operator-issued
read-only production secret file. The API and storefront never receive the
Bale token. No permission is granted by deploying the image alone.

Before opening the site chat: exact merged SHA and all release CI gates green,
fresh verified backup and sufficient disk, additive support-chat migrations
complete, full authenticated staging tests and independent replies from each
of the two approved operators into separate conversations, and site owner
approval that the exact bot is exclusive (no other poller or webhook).
Log shipping, traces and proxies must not include outbound request URLs or
message bodies. Verify the actual migration and authenticated staff/customer
scopes separately. A stopped container or generic log is not proof of receipt.

Keep the production secret outside the repository and web root, a 0600
regular file owned by the API image's node UID. It is separate from staging
and contains only token, botId, botUsername and exactly two operators with
distinct senderId and chatId. Bind just this file to the dedicated worker.
Do not rotate bot identity on an existing queue, reuse staging state, run a
second copy, or reset the cursor to retry an ambiguous delivery. The optional
service's fixed container name constrains the one-host deployment; the existing
DB transaction lease additionally serializes polling and persisted cursors.
The existing per-recipient lease/unique constraints and reply event ledger
prevent duplicate sends/replies. Uncertain sends are never retried automatically.

Verify that the worker is healthy and completes approved canaries before
enabling site intake/outbox and storefront launcher. Identity preflight checks
the bot and verifies there is no configured webhook. No lookups above reveal
the token/provider error contents, and all outbound notices contain a fixed
generic phrase and optionally an opaque conversation reference. Preserve media
worker and all payment, login, GA4 and other integrations unchanged.

To disable/roll back: disable intake/launcher and outbox first, stop the optional
worker with the same project/overlay, verify no provider polling remains, then
restore only prior app containers if needed. Keep pending notices, DB/cursor
and backups intact; never replay an uncertain notification. Do not retain both
old and new workers during a version switch. A regular backup/image rollout and
a live configuration activation are distinct release checkpoints.

## Website and transcript visibility
The public contacts response carries the commissioned bit only when enabled.
That response is never cached; default-off responses retain the existing
contacts cache and payload. The storefront does not perform an extra probe,
does not send credentials, and keeps the established same-origin contacts path.
GET /api/v1/support-chat/availability remains an anonymous no-store operator
probe and exposes only a boolean. Set SUPPORT_CHAT_LAUNCHER_COMMISSIONED on
the API only after both operator replies are confirmed, with the existing API
chat and outbox flags. Keep secrets off the web build and text forwarding off.
Before stopping the worker, disable API intake and unset the commissioned
flag. The storefront keeps its ordinary contact fallback for errors or absent
availability and reuses the established single refresh when a tab becomes
visible and once per minute.

The transcript page is separate and never inherits the Bale bindings. Gate
the server-only admin route explicitly, pass SUPPORT_CHAT_ADMIN_PREVIEW only
to the authorized admin service for this existing route, and restrict transcript
API access using its existing explicit staff allowlist. Verify authorized
access plus denial for an unrelated staff account before exposing it; do not
grant a role per phone or transfer the worker's token to admin.

## Provider throttling
An explicit 429 pauses the whole production worker before any new provider
request (including identity checks, deliveries and polling). Respect a valid
Retry-After; without a valid hint the worker exits normally, deliberately
without an automatic failure restart. A claimed send that hits this path
remains uncertain and is never retried. Never shorten a running cooldown by
restarting, replacing or manually starting the worker. Cooldown is in-process,
not persisted: following a host/container interruption, keep this integration
disabled until the provider's cooldown is known to have elapsed and the
operator has reconciled any uncertain deliveries. Do not infer a provider
quota or enable additional pollers.
