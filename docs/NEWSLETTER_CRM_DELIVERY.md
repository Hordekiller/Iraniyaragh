# Newsletter and SMS CRM delivery

The new authenticated newsletter uses only the phone/email already verified by the
customer account. The public readiness API does not offer fake success. SMS opt-in
covers newsletter campaigns and SMS copies of explicitly chosen price/stock watches
and cart reminders; the existing in-app consent and individual watch/cart controls
remain independent. The receipt/dispatch tracking SMS and OTP services are unchanged.

Current consent is versioned and audited without storing another copy of the
recipient address. Customers can withdraw from /account/notifications even if
the provider is paused, or directly from the SMS link without login/OTP. The URL
fragment carries a random 256-bit, single-purpose capability and is never sent
in the initial GET. The user explicitly confirms via a bounded/rate-limited
POST body. Only a SHA-256 purpose-bound digest is stored on the delivery claim;
the plaintext token exists in transit only. A token revokes only the exact
consent generation and never grants account access or exposes identity.
Repeated or stale links return the same non-enumerating response. Authenticated opt-in carries the current consent generation and cannot resurrect a withdrawn membership even after request-idempotency retention expires. Explicit withdrawals increment the generation even from an initially disabled state. The dispatch boundary is the committed claim: withdrawal
and cancellation prevent later claims but cannot recall a provider request already
in flight. No historical data is backfilled or sent automatically.

## Commissioning (default OFF)

A dedicated SMS.ir commercial account/API key and an approved sending line are
required. OTP credentials/template approval do not authorize promotional sends.
Use the production secret configuration only, never browser JavaScript or Git.
Do not enable until the operator verifies the line, provider consent obligations,
actual rate including all multi-part SMS segments and controlled handset receipt.

- NEWSLETTER_SMS_ENABLED=true (otherwise no sends and UI unavailable)
- NEWSLETTER_SMS_APPROVED_POLICY_VERSION=20261225-v1 (explicit approval of the
  current policy, line and opt-out workflow)
- NEWSLETTER_SMS_API_KEY (dedicated secret)
- NEWSLETTER_SMS_LINE_NUMBER (approved exact integer line)
- NEWSLETTER_SMS_TIMEOUT_MS (500–10000, default 5000)
- NEWSLETTER_SMS_MAX_RECIPIENTS (1–1000 per campaign)
- NEWSLETTER_SMS_MAX_COST_PER_SEND_IRR (owner-confirmed maximum all-inclusive IRR
  charge for a complete allowed 200 UTF-16 code-unit multipart message (90 body units + mandatory opt-out link))
- NEWSLETTER_SMS_DAILY_MAX_SENDS (1–1000 rolling 24-hour claims)
- NEWSLETTER_SMS_MIN_INTERVAL_HOURS (24–720 rolling hours per recipient)

Campaign budget bounds reserve the approved maximum cost at claim time, including
ambiguous attempts. They are not actual carrier billing. The rolling daily attempt
cap also limits alert traffic. Scheduling windows are checked at enqueue and claim;
the provider cannot independently schedule queued traffic. Existing staff MFA and
settings.manage protect campaign commands and subscriber counts. API tokens and
destination numbers do not appear in campaign statistics.

The SMS.ir adapter uses the official line API and header authentication:
[SMS.ir official TypeScript SDK](https://github.com/IPeCompany/SmsPanelV2.TypeScript)
and [official .NET SDK](https://github.com/IPeCompany/SmsPanelV2.dotNet).
Each request has exactly one recipient. Success requires a valid message ID and
pack ID; SUBMITTED means accepted by the provider, not handset delivery. Unknown
transport/response outcomes and interrupted claims are not automatically repeated.
Provider reconciliation of unknown outcomes and handset delivery/line acceptance
remain operational release gates.

Email is unavailable until a verified email provider and authorized sending domain
are commissioned; there is no invented email transport or fake registration.
The channel enum and consent generation are provider-independent. Add email
verification/destination-change invalidation, a dedicated approved sender
(SPF/DKIM/DMARC), unsubscribe handling and bounced-address suppression before
adding an email adapter. Reuse the consent and durable dispatch boundaries;
do not route email through the SMS adapter or import unverified contacts.
A welcome discount is not promised or automatically created: approved discount
terms and the existing Promotions Engine must be used before enabling that offer.

The migrations are additive. Existing inbox campaigns remain IN_APP/ALL by default.
No new workers or containers are required. The existing commerce-maintenance
campaign worker dispatches at most three marketing requests per pass. OTP and order
SMS have independent existing delivery workers. Production enablement must follow
normal CI, staging, release and owner acceptance checks; no real send in CI.

## Read-only commissioning diagnostics
Admin readiness reports only validated field presence, independent gates, UTC
cutoffs, safe reason codes and validated numerical cost/recipient limits. It
does not return the commercial secret, line number, test mobile or provider
approval. Missing/invalid marketing values do not change the independent
transactional OTP gate. Set actual values privately, never in a Git commit.
A template ID above signed 32-bit range raises a compatibility warning without
invalidating existing historical template IDs. SMS.ir SDKs have differing ID
representations; verify accepted IDs through the approved provider panel.
A future/invalid cutoff is not currently ready. Delivery reports and provider
health remain explicitly distinct from actual handset acceptance. Marketing
delivery reports and separate commercial test sends are not implemented here.

### Marketing delivery evidence (default off)
Set `NEWSLETTER_SMS_REPORT_ENABLED=true` only after a fully commissioned newsletter SMS line, key and provider report acceptance test. Newly submitted records after activation retain the verified dispatch line and claim instant; prior sends have no reliable report enrollment and stay unknown. A distinct durable PostgreSQL lease limits report polls to three rows per minute with eight attempts, backoff and provider-wide pause on throttling/unavailability. GET /v1/send/{messageId} is documented by the official SMS.ir .NET SDK; reported identifier, dispatch line and send time must match. Only handset delivery (state 1) counts as delivered. Status and cost are observations, never a new message send or a retry of an ambiguous send.

The official SDK documents a decimal `cost` field, not a verified billing currency or final settlement. Store exact bounded decimal evidence without rounding; aggregate separately from configured IRR spending caps, label unit and settlement unverified, and distinguish count with evidence from unknown values. No messages or credentials are displayed. No production account was contacted during automated testing. Verify currency/settlement independently before using this evidence for accounting.

The settings-managed newsletter panel also shows a bounded 30-day aggregate for automatic marketing alerts (without recipient details), separate from campaign totals. Historical unknown receipts remain distinguishable from unsuccessful handset delivery.

## Review invitation after delivery (default off)

Separate, optional account permission is required in addition to current verified
SMS newsletter membership. Existing consent and prior orders do not grant it.
The independent grant binds the current newsletter generation; either authenticated
or link withdrawal of newsletter membership invalidates it, even after re-enrollment.
Independent withdrawal and reapproval never replay a previous product invitation.

Commissioning requires the approved bulk SMS line (not OTP/templates), approved
invitation and opt-out wording, verified multipart tariff and explicit owner approval:

- `NEWSLETTER_REVIEW_INVITATIONS_ENABLED=true`
- `NEWSLETTER_REVIEW_INVITATIONS_APPROVED_POLICY_VERSION=20261227-v1`
- `NEWSLETTER_REVIEW_INVITATIONS_NOT_BEFORE` exact ISO UTC timestamp including milliseconds, chosen at commissioning; no backfill.

The normal shipment-delivered outbox transaction inserts a bounded durable intent
only for orders with a paid live payment reference and recorded staff delivery evidence after
both consents and the activation cutoff. No refund/return, demo, already-reviewed
or unavailable product is solicited. A deterministic eligible product is chosen
from the order's first 40 matching lines; at most one invitation per order and per
customer/product. Overlength/non-ASCII canonical slugs that cannot fit the approved
SMS body are skipped instead of inventing shortened links. Content links to the
public product's review section, never contains account/order identifiers or login
tokens. Actual review publication uses the existing authenticated verified-purchase
flow; no incentives for positive reviews.

The existing marketing queue rechecks consent, product/order eligibility, delivery
evidence, expiry and configuration at claim, shares daily and member-frequency
caps, appends the same global unsubscribe capability and never retries uncertain
provider calls. No new worker or external integration is introduced. Pending review
intents expire at the 24-hour boundary. Admin readiness is configuration evidence
only, not provider or handset acceptance. Independent review withdrawal does not
revoke ordinary newsletter membership.
