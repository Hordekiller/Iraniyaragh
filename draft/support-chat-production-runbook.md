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

## Paid-order notices: separate opt-in (leave off for chat launch)
Enable only after customer disclosure, applicable consent/legal basis, provider
processing terms, operator access/forwarding and deletion/retention controls
are verified, exact migration/CI pass, and both private accounts have received
approved synthetic canaries. Keep off if affirmative order-level consent is
required until such proof is captured and enforced per order. Do not send live
data during testing or require this integration for checkout completion.

Only this worker gets SUPPORT_CHAT_BALE_PAID_ORDERS_ENABLED,
SUPPORT_CHAT_BALE_PAID_ORDERS_DISCLOSURE_APPROVED, and
SUPPORT_CHAT_BALE_PAID_ORDERS_CUTOVER (the approved disclosure effective instant,
exact UTC ISO with milliseconds; never retro-date). Purchases before cutover
and events older than 24h are excluded. Both chat IDs come from the same
verified private worker binding. No extra poller or provider throughput quota.
At most one paid part runs in an idle or reserved cycle. After four busy support cycles, a queued paid notice may take the next existing send cycle without adding a burst. Provider throttling remains authoritative. The paid-order flag does not change the separate support text and consent controls.
Pickup omits delivery-only address. Payment credentials, staff notes, profile
data and session data are never projected. Amounts use تومان only when all values convert exactly, otherwise ریال.

Ledger stores only order ID, part index, digest, state and timestamp. Never
log payloads, recipient IDs, addresses, tokens or provider URLs. Do not replay
an uncertain claim or rotate recipient IDs mid-order; reconcile in the site
panel. Stop the optional worker before changing recipients and remove the
order opt-in independently during an incident. Rollback preserves the ledger
and all existing order/payment data.

For launch scale validation, inspect the 24-hour selector with representative
staging EXPLAIN (ANALYZE, BUFFERS) rather than assuming a provider or database
quota. Its status/kind/createdAt predicates match the existing OutboxEffect
composite index, and its joins use the Order, Payment, OutboxEvent, DoorOrder
and delivery primary keys. Do not add a production index without evidence.

### Optional support text and contact intake (candidate only)

The normal notification remains reference-only and carries the fixed
`#پشتیبانی` tag. Keep general forwarding disabled until
`20261217123000_bale_support_contact_binding` (and its predecessors) has applied and
both the API and singleton worker have been upgraded to the contact-bound
release. Gate the API and worker with
`SUPPORT_CHAT_CONTACT_REQUIRED=true`, `SUPPORT_CHAT_BALE_TEXT_FORWARDING=true`,
`SUPPORT_CHAT_BALE_TEXT_DISCLOSURE_APPROVED=true` and an explicit, fresh UTC
`SUPPORT_CHAT_BALE_TEXT_NOT_BEFORE` (ISO 8601 with milliseconds and Z).
The disclosure flag is an operator decision, not a customer's consent; in
production leave it off unless applicable privacy and service-provider requirements
have been reviewed and the site's general privacy policy is accurate. If separate
consent is required, do not enable this mode. Keep the two verified private
operators. Do not enable the retired `SUPPORT_CHAT_BALE_TEXT_ENABLED` flag.

The chat has its normal send action, with no checkbox or provider text in the
composer. The server alone records a routing policy version for new messages
when the configured gates and cutover are active. A changed verified mobile
requires re-entering the customer's name and matching current phone. The new
marker binds the exact message to the approved cutoff, registered name and
verified phone at capture. Each recipient's claim and immediate pre-send
check confirm the same current active, non-deleted account and contact, including the phone's
verification generation. Missing or changed proof, including all old v1
general markers, always sends reference-only. Do not edit or backfill old
markers. Use synthetic conversations to
verify both operators can independently reply via Bale Reply to the original
support notice and each reply reaches only its intended thread. When any gate
is missing, before cutover, on recognizable credentials or when text cannot be
bounded/sanitized, only the reference is sent. The site stores the complete
original text and the verified mobile and provided name in its private support
data. The approved private support notification may include the verified contact name and mobile only alongside an eligible current message. Redaction is best-effort.
To roll back, gracefully stop the worker, disable general forwarding in both
environments (before starting any older image), and restart with reference-only
notices. Do not backdate the next cutover. A provider request already handed off
cannot be recalled if contact changes after the final check. No paid-order flags
or owner-only canary gates are changed by this migration.

### Optional Bale operator coordination

After applying the additive `20261216130000_bale_support_operator_coordination`
migration, set `SUPPORT_CHAT_BALE_OPERATOR_COORDINATION=true` only on the
existing singleton worker. The first accepted Bale reply to an original
customer message wins across the two accounts; later replies to that same
original are consumed without posting. A newer customer message has its own
claim. Manual staff replies from the protected web admin are unchanged and
are not in this Bale-vs-Bale arbitration scope. An informational notice with a
bounded, sanitized copy is delivered to the other paired account only; unsafe
copy falls back to status with the opaque conversation reference. This
notice cannot route back to the customer through Bale Reply. Coordination uses
the existing idle or reserved background send slot and shared provider
cooldown. When both background queues have work, alternate copy and paid
notices without adding provider sends to the same cycle.
No eager or historical scan is performed and pending notices expire after one
hour; an ambiguous delivery is never resent. Test with synthetic messages on
both accounts before rollout and leave the feature off unless authorized.
