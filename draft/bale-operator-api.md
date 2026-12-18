# Bale operator mini-app — API release contract

This is first-party access to the Iranian Yaragh order and support views, not
a staff sign-in, a backfill, or permission to forward transcripts or customer
details to a provider. The API does not require the global plaintext or
order-notification flags. Keep both OFF for a panel-only rollout. Neither
the Android app nor ordinary browser cookies can authorize these endpoints.

## Independent prerequisites

* Ship the reviewed operator UI, isolated Nginx route, API, and support flow
  together on an exact tested revision. Use a recent verified recovery copy.
  Never combine this with an owner-test or staging worker configuration.
* Existing production worker remains the sole holder of the bot API token.
  Validate its two private sender/chat bindings with the owner, in the intended
  slot order. No group IDs or added recipients. Require a singleton worker,
  healthy shared Redis with persistence and no eviction of active proof keys,
  PostgreSQL UTC timestamps and synchronized clocks.
* The normal production overlay for the worker does **not** configure the API.
  For both API and worker, explicitly pass the same values for
  SUPPORT_CHAT_ENABLED, SUPPORT_CHAT_BALE_OUTBOX_ENABLED,
  SUPPORT_CHAT_CONTACT_REQUIRED and SUPPORT_CHAT_BALE_OPERATOR_COORDINATION
  (all true). Verify each runtime boolean without printing environment dumps.
  Confirm API PUBLIC_WEB_ORIGIN is exactly https://iraniyaragh.com. User contact
  requires a signed-in, verified phone and a name; a changed phone prompts for
  confirmation again. When text forwarding is off only the generic reference
  notice is emitted, even after contact intake.
* Provision with Node.js as the service UID, in a trusted, owner-only directory,
  offline. Run scripts/provision-bale-panel.mjs with two absolute path arguments:
  first the existing owner-only 0600 production worker file, second a fresh
  owner-only 0700 output directory. Neither argument contains secret material.
  This utility does not contact the bot and will not print or overwrite a key.
  The output panel.json is mode 0600. It contains exactly two bindings and the
  binary HMAC-SHA256 of the token keyed by WebAppData, encoded in hex. This
  derived key cannot send provider messages but CAN forge operator launches:
  treat it as a signing secret. Never put it in env, web assets, logs or Git.
  Only the trusted offline provisioning job reads the source to derive the key.
* Add infrastructure/docker/compose.bale-panel.yml **only** to the explicit
  production API service invocation. Supply SUPPORT_CHAT_BALE_PANEL_SECRET_HOST_FILE
  as the absolute path of that derived file. The overlay mounts only that file
  read-only in the API, never a secret directory. Base deploys omit the overlay
  and therefore default to unavailable. Apply the forward
  20261218100000_bale_panel_contact_generation migration before switching the
  API image; the nullable private marker never backfills old messages.
* Set SUPPORT_CHAT_BALE_PANEL_CUTOVER to the approved launch time, in strict
  UTC ISO with milliseconds, never backdated. Set SUPPORT_CHAT_BALE_PANEL_ENABLED
  true only after verification. Recreate API with the overlay; confirm ordinary
  health checks and that unauthenticated panel reads cannot return any data.
  Coordinate an actual owner-only menu launch on both devices, one chat/reply
  and one new owner-controlled paid order before declaring end-to-end success.
  No secret, live customer data, or session token belongs in test evidence.

## Authentication and scope

Official reference: https://docs.bale.ai/miniapp (WebAppInitData and validation).
POST /api/v1/bale/operator/session accepts exactly one JSON field, initData,
from the canonical storefront origin. Verify original signed fields without
re-serializing JSON. Allow ages from -15 through 120 seconds, reject non-sender
chat contexts, require the signed user ID to match one configured sender ID.
Each query proof can be used once; Redis reserves it for 150 seconds atomically
with session rotation. A new launch replaces only that operator's slot.
Authenticated requests require a memory-only bearer, matching user agent, current
roster, key and cutover. Absolute TTL 300 seconds, no refresh or cookie fallback.
DELETE /session releases only the current token. Close/re-open from Bale to renew.
Application limits are 12 launch attempts/IP and 90 authenticated reads/writes
per slot per minute; these are not provider quotas. Redis errors fail closed.

GET /orders?page=1 gives 20 summaries at a time; GET /orders/:id independently
checks the same eligibility in a repeatable-read snapshot. Only ordinary live,
verified and paid orders created on or after cutover qualify. The list includes
30 days or active unshipped fulfillment; credits, custom doors, claims, refunds,
multiple paid tenders, sandbox and incomplete proof are excluded. This is a
dispatch view, not a financial ledger. Prices are exact decimal strings in IRR.
The mutable customer profile is separate from the purchase recipient snapshot.
Do not infer a delivery address from profile data. Pickup suppresses destination,
postal and shipping tracking fields. Audit retains only slot, action and request
reference. Do not send API results to logging, analytics or persistent web storage.

Each new customer message sent while the panel and current verified contact are
valid belongs to that specific contact generation and commissioned panel
revision. Previous contact registrations, account verification generations and
untagged messages do not become visible again after reconfirmation. The
first-party marker is distinct from the external-notice marker, and neither
enables broader forwarding or paid-order delivery. No contact marker or
customer data belongs in provider logs, browser storage or status notifications.

Support detail and history return an opaque generation identifier (not the
stored contact marker). Presence and reply accept expectedGeneration. A
history cursor or send from an old contact generation is unavailable (404),
whereas a stale reply revision within the current generation still produces
its ordinary 409 across the two operators. Browser state and drafts must be
cleared on a generation boundary, not on a normal same-generation conflict.

## Disable and rotate

Disable the panel flag, recreate API and remove the menu entry before any roster
or key change. Preserve unrelated production settings. Do not re-enable with an
old cutover after a disable, recovery or Redis data loss: allow the prior proof
and session window to expire, use a new cutover, freshly derive from the current
worker file and recreate the API mount. Bind-mounted files do not follow a host
rename. Verify denied anonymous access before retiring the prior file. If the
worker is disabled or unpaired, keep panel access disabled too.

## Isolated verification

Run node --test scripts/provision-bale-panel.test.mjs. Run the API's normal
Vitest support-chat suites, ESLint, TypeScript, and integration tests against an
isolated migrated PostgreSQL *_test database only. To exercise the actual Lua
scripts, run the operator spec with IY_BALE_PANEL_TEST_REDIS_SOCKET set to an
isolated owner-only local Unix socket under /tmp/iy-panel-test.XXXXXXXX/redis.sock
and TCP disabled. Never run these tests against a shared or production service.
