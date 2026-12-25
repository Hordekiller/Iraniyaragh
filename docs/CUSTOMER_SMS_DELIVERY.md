# Customer transactional SMS delivery (#314)

Scope: the worker sends an SMS.ir verification-template message for three durable
outbox effects: verified payment, staff dispatch and staff-attested delivery.
Existing templates receive one `Order` variable (the order number, at most 25
characters). An optional separately approved `Order` + `Tracking` template can
replace the dispatch SMS; it is disabled by default and must be commissioned
after owner-controlled handset acceptance. The worker checks the exact committed
shipment ID from the dispatch event, binds it to its order and uses only an
unmodified 4–25-character identifier. Otherwise it sends the original dispatch
message (the customer can see the full code in the authenticated order page).
There is still one SMS effect per dispatch event, and no new historical backfill.
Latest-attempt template ID and purpose (not a complete attempt history) are recorded before dispatch; no tracking code, phone
number or address is added to outbox delivery evidence. No fallback follows an
attempted provider send, even on rejection or uncertainty. This is provider *acceptance*, not handset delivery proof.

The shipping events are written in the same serializable transaction as the
shipment/fulfillment command. The existing outbox relay projects them into one
effect each. The worker polls pending customer effects in bounded batches and
atomically changes `PENDING` to `FAILED` before calling the provider. This is
intentional: after a crash, timeout, thrown error or ambiguous upstream result,
an automatic resend could duplicate an SMS. An accepted result is `COMPLETED`
with the provider message ID. Only a definite SMS.ir status 20 without contradictory acceptance evidence is retried with
bounded backoff (at most eight attempts). A proven throttle also ends that worker pass and defers its next pass for at least 60 seconds; other unclaimed effects retain their original state. This is a per-worker protective limit, not a distributed provider quota. Rejection, unavailable, ambiguous
result or a missing template stays `FAILED` for human investigation. Never
blindly reset `FAILED` to `PENDING`; first check the provider dashboard for
the effect's `providerMessageId`/time and the customer's delivery evidence.

The Admin template section persists non-secret IDs and dispatch reads them live.
Private environment IDs remain fallback only until the first database save.
Staging/production configuration requires distinct approved verification
template IDs: `SMS_IR_ORDER_PAID_TEMPLATE_ID`,
`SMS_IR_SHIPMENT_DISPATCHED_TEMPLATE_ID`, and
`SMS_IR_SHIPMENT_DELIVERED_TEMPLATE_ID`, in addition to the OTP template/key.
Each existing template must define the `Order` parameter and customer-safe Persian copy.
The optional tracking ID is distinct and never a required startup setting. Legacy
admin updates that omit the optional field preserve it; explicit null clears it.
An ID alone does not enable tracking. Set the canonical UTC activation cutoff `SMS_IR_SHIPMENT_TRACKING_FROM` at commissioning; dispatch events older than that retain the original template, including pending retries. Missing/future cutoff leaves legacy behavior. Enable the private feature flag only after
the real template is approved and a controlled handset receives the exact code.
In development/test the fake provider can be used. Real account, sender,
template, timeout and handset acceptance remain under #114. Keep keys and
personal data out of issues, logs, and test artifacts.

Operator diagnostics: inspect `OutboxEffect` by `kind`, `status`,
`lastResultCode`, `lastAttemptAt`, `attemptCount` and `providerMessageId`;
join `OutboxEvent` to distinguish unprojected from undelivered effects. No
automatic replay of uncertain results is provided. The worker logs aggregate
counts only. A future operations UI can expose masked diagnostics and a
reviewed manual retry policy, but that is not a pretext to resend unknowns.


## Real provider acceptance

See [SMS.ir staging acceptance](SMS_IR_STAGING_ACCEPTANCE.md) for approved private
templates and real handset evidence. Network/TLS/stream failures, HTTP 5xx,
unprovable success and generic/undocumented provider results are `unknown_result`;
no automatic resend follows them. Customer OTP exposes this uncertainty without
invalidating a potentially delivered challenge or bypassing cooldown. A provider
throttle invalidates the undelivered challenge and returns 429 with Retry-After.
Admin account validation uses the non-sending credit endpoint and never projects
credit, secrets, raw responses or full destinations. Controlled operator tests
have a separate durable pre-dispatch claim; they are not login challenges.


## Additional order lifecycle notices (default off)

- Confirmed payment remains the existing paid SMS. ORDER_CREATED is already in
  the customer inbox and represents an unpaid order; do not send a second SMS
  immediately before a likely payment. Payment failures stay visible in checkout
  and the inbox; ambiguous attempts are not advertised as failures.
- ORDER_CANCELLED and ORDER_EXPIRED each use their existing committed outbox
  event and its original unique effect. The optional template communicates only
  cancellation/expiry; it does not claim any money was returned.
- ORDER_READY_TO_SHIP is produced in the same serializable transaction after
  financial authorization, exact item-pick proof and a successful ready
  transition. The worker rechecks the associated fulfillment, current ready
  status and financial proof. Dispatched, delivered, cancelled and returned
  orders suppress stale ready SMS. The copy confirms preparation, not a promise
  about delivery/pickup timing.
- PAYMENT_REFUNDED is a staff-recorded refund with a reference, not a gateway
  verified bank settlement. Its existing inbox wording is "refund recorded";
  do not add an SMS claiming funds have arrived or use marketing templates.
- New optional status slots use only `Order`; no second send per effect. Enable
  `SMS_IR_ORDER_STATUS_ENABLED` only after owner-controlled acceptance and set a
  fresh canonical UTC `SMS_IR_ORDER_STATUS_FROM` cutoff. Templates not configured
  are not selected. Optional template settings are checked again before each claim and immediately before recording the send evidence; a changed ID requeues only the known-unsent claim. A provider call already in flight cannot be withdrawn. Configure all desired IDs before enabling, and use a fresh
  cutoff on recommissioning rather than intentionally replaying a historical
  backlog. Unlike tracking, there is no old status SMS fallback.


## Read-only SMS.ir delivery reports (default off)

The official Message Report API uses `GET /v1/send/{messageId}`, authenticated
with the existing server-side SMS.ir key. The adapter reads at most 32 KiB, uses
the configured bounded request timeout, refuses redirects and arbitrary
identifiers, matches the returned positive ID and checks documented UNIX send
seconds against the original dispatch attempt (10-minute tolerance). The vendor
response includes message text and mobile; neither is stored, logged or exposed.
Only the mapped state and local check time are retained.

Vendor state 1 proves handset receipt; 5 means carrier received, not handset
receipt. State 3 is processing. States 2/4/6/7 are vendor-reported failure; null,
unknown, stale, missing or malformed reports do not prove delivery. A missing
report (including vendor status 111) never authorizes resending the original SMS.
The original accepted send evidence is immutable.

Commission using the private `SMS_IR_DELIVERY_REPORT_ENABLED` and fresh UTC
`SMS_IR_DELIVERY_REPORT_FROM` after controlled provider acceptance. Newly
accepted sends whose original dispatch attempt started at or after this cutoff
are enrolled; old rows are not backfilled. A send accepted after the cutoff but
started earlier is not enrolled.
Rotate to a different account only with a fresh cutoff. Disable the flag to
stop reads. The existing worker reuses its pass (no new container/cron).
A persisted global lease permits at most five candidate reads/minute across
replicas, first due two minutes after acceptance, thereafter exponential delay
and eight attempts maximum. Throttle/unavailable pauses the shared lease 15
minutes. Atomic read claims prevent duplicate simultaneous lookup for the same
row. A report cannot cause another send or modify payment/order/shipment state.
The protected admin diagnostics return only a seven-day aggregate (further bounded
by the current commissioning cutoff, excluding retired prior cohorts) of monitored
provider-accepted SMS, carrier, handset, pending, failure and unknown; accepted
is the total cohort and is not handset success.

Primary API references:
- https://github.com/IPeCompany/SmsPanelV2.TypeScript/blob/c9ccdf1d63656e0615f8e278a2bec68d10ab0414/src/report/reportMessage.ts
- https://github.com/IPeCompany/SmsPanelV2.DotNet/blob/70d49647809c1daf9afeed762646800589a9e760/IPE.SmsIrClient/Models/Results/MessageReportResult.cs
- https://github.com/IPeCompany/SmsPanelV2.Laravel/blob/3d9054e54ac90b301e1e0c393e65461676365adb/resources/lang/fa.php
