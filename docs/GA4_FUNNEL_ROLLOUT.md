# Consent-gated web GA4 funnel

Both storefront and API runtime flags `GA4_FUNNEL_ENABLED` and `GA4_FUNNEL_PRIVACY_APPROVED` default to false. Neither may be enabled before privacy approval and staging acceptance.
Existing public-only acceptance does not authorize new events; the updated
notice requires a new choice, retaining previous rejections. Disable on both
services by setting the flag false, preserving the durable event ledger.
No change to payment verification, redirect or order creation.

The public tag emits `view_item` (selected public variant) and captures a
consented GA client/session pair in tab storage for at most thirty minutes.
Private pages never load the tag or emit private URLs. After the authenticated
create or at payment start, the first-party request submits only expanded
consent and the validated GA attribution pair. The server re-reads the
authenticated owner's pending order and stages its short-lived context. A
bounded worker pass observes the existing verified payment outbox, joins the
fully paid order/payment (no event-payload trust), atomically claims the
consent record, and rechecks the verified paid state. It never modifies the
payment callback, order state, or acknowledgement of non-analytics outbox
events. No receipt revisit is needed after the authenticated checkout capture. The small
first-party request opts into browser keepalive across redirect, but a request
never delivered (e.g. an offline customer) cannot be counted. Fulfillment/
shipment statuses live on separate records; a still-paid order remains eligible
while processing, shipped, or delivered. Canceled, returned, refunded, or
credit-only orders are not treated as verified gateway purchases.
Only public variant IDs
and quantities enter the Google Measurement Protocol payload. Identifiers
such as the order number, customer ID, private URL and contact data are not
sent. IRR is absent from [Google's currency reference](https://support.google.com/analytics/answer/9796179);
omit all money fields and use first-party settlement reports for revenue.

The ledger has a unique key per event and source order, using a deterministic,
opaque transaction digest. A claim is inserted before network I/O; concurrent
requests and later reloads cannot repeat the delivery. A provider 2xx means
transport acceptance, not receipt in the property. A process crash after claim
or ambiguous provider result is intentionally not retried; the ledger records
CLAIMED or UNCONFIRMED for review. This is conservative at-most-once telemetry,
not a guaranteed settlement export. Users who never stage an authenticated consented checkout context (blocked tag, separate browser session, guest checkout or rejection) and payments verified after expiry are not tracked. Contexts are purged on active worker passes; before disabling, arrange an explicit purge of these short-lived analytics rows, because the default-off worker does not access the tables. Do not market this as accounting.

Provide the server-only `GA4_FUNNEL_API_SECRET` and
`GA4_FUNNEL_MEASUREMENT_ID`; both must be valid and set or the endpoint refuses
before touching database or network. The opt-in storefront and API share this Measurement ID; a mismatch refuses the
consent grant. The web container needs the public Measurement ID but never the API
secret. Set `GA4_FUNNEL_STAGING_MODE=true` in isolated staging: the storefront suppresses
all GA bootstrap when the feature/approval/test ID is missing or the ID is
the known production property. The API also refuses the known live property in staging.
The default-off production web keeps its existing legacy tag unchanged. Disable and purge
short-lived consent grants/contexts before switching Measurement IDs; never log
the secret or Measurement Protocol URL.

Before switching the flag on, review consent/disclosure and property enhanced
measurement settings: automatic history page views/forms must not bypass the
storefront's explicit allowlist. Run synthetic paid/unpaid/repeated receipts,
including a matching ownership failure, and verify outbound shape and
transaction counts in a test property or intercepted transport. Use Google's
validation endpoint with separate sandbox credentials before relying on
production reports. Verify organic attribution separately with an approved real
public landing and inspect sanitized query/POST batches; DebugView receipt and
processed Traffic acquisition are different checks. Search Console clicks are
not GA4 sessions. The default-off merge/deploy does not certify attribution.

## Revocation and remaining release checks

The browser obtains a fresh server-generated consent capability only after an explicit
accept click (parallel browser tabs serialize cookie-changing requests). A host-only
Secure/HttpOnly/SameSite=Strict cookie contains the token, while the server keeps only
its SHA-256 digest, policy version and 30-minute expiry. Capture requires the capability
in addition to unchanged order-ownership authentication. The logged-out browser can
revoke only its own capability. Grant/revoke/capture enforce the exact HTTPS
`GA4_FUNNEL_ORIGIN` and reject cross-origin fetch metadata. SQL cascade removes
the pending contexts when the generation is removed; an atomic generation-locked
dispatch claim and fresh generation check suppress later sends. No SQL lock extends
over Google RTT. A request already in flight cannot be recalled; only a revoke
committed and observed before dispatch can suppress it. No server feedback creates
new consent automatically. Browsers without Web Locks cannot opt in to the new scope.

While offline, the browser stops tracking locally, displays visible server-pending
state, and retries on reconnect or reopening the storefront; it cannot recall or
instruct the server until connected. The 30-minute grant bounds that case. The
worker suppresses expired grants even if purge was stopped. Delete expired grant
rows analytically on worker sweeps; purge remaining grants on a disabled rollback
without touching payment/order data. No GA4 IDs or cookie proofs go into access
logs; ensure proxy/server request logging omits cookies/authorization.

Before activation: independent code review, exact-domain/secure-cookie proxy rehearsal
on HTTPS staging, install/verify reasonable edge request limits on the anonymous grant
route, run two-session concurrency tests on the staging PostgreSQL, and verify an
approved test property receives consented mock events with no money/URL/PII.
A backend transport 2xx is not evidence of processing. Test unattributed vs organic
public web traffic before making any acquisition claims. Do not deploy credentials
or turn on flags in a mere draft PR. Anonymous issuance uses the existing keyed-IP
Redis limiter in its own budget (no reuse of the sign-in bucket). Revocation
does not depend on that limiter. Remove query strings from any external HTTP
instrumentation/proxy tracing; Google authenticates using a query secret.

## Investigating a missing purchase (#621)

A synthetic pending checkout followed by verified payment reproduced a gap.
A worker order-read timeout used to discard the context before any delivery
claim. Selection is now advisory. Consumption and the durable purchase claim
commit together. A failed read can be reconsidered only during the original
grant, while payment still qualifies. Concurrent sweeps may read the same
candidate. Only the successful claim can dispatch. Never replay historical
orders, CLAIMED or UNCONFIRMED deliveries.

On a synthetic browser journey, inspect the local console counters prefixed
with `funnel:`. Consent suppression, missing attribution (including blocked
tags or a different tab), invalid, unavailable or expired session data and
failed first-party submission are distinct. These counters stay in the tab.
A missing session alone cannot distinguish blockers from a new tab.

API and worker logs report fixed cumulative counts per process at most once
per minute of activity. Compare deltas within a process lifetime. Missing
cookies and inactive grants differ from invalid inputs. Expired grants count
cleanup, not missed purchases. Preclaim read failures are a subset of internal
errors. Evidence rejection, postclaim revocation and unconfirmed transport
are distinct. None of these totals identifies an order. Absence of a retained
context proves neither a refusal nor prior consent. Compare aggregate durable
claim states separately from GA reporting. A transport timeout after claim
must never lead to another send.

Repeat the isolated order-read integration suite with a synthetic database
and mocked transport. Expect no purchase before verification, one purchase
attempt after a transient read error and concurrent sweeps, and no further
attempt after a timeout. Repeat payment redirect checks at mobile and desktop
widths with sandbox navigation intercepted. Roll back by disabling collection
on all runtimes, following the purge procedure above and preserving the
delivery ledger. No migration or payment rollback is needed.
