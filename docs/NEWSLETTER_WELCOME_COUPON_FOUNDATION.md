# Newsletter welcome coupon (default off; no live offer)

The verified SMS newsletter account path can preview an approved offer, issue
one customer-bound coupon on a fresh opt-in, and read it back in the same
private account page. With separate approval a durable marketing outbox entry is also created; no provider is called by the consent path, no public code is exposed,
and there is no guessed amount or expiry. Deployment alone cannot enable it.

All five explicit environment settings are required:

- `NEWSLETTER_WELCOME_COUPON_ENABLED=true`
- `NEWSLETTER_WELCOME_CUSTOMER_DISPLAY_ENABLED=true` (commission only after controlled verified-account presentation acceptance)
- `NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION` equals the current approved SMS newsletter consent version
- `NEWSLETTER_WELCOME_PROMOTION_ID` equals the existing approved coupon promotion
- `NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION` equals its exact canonical positive integer version

The independent SMS marketing gate must also be ready. Admin readiness reports
a bounded blocker separately from SMS readiness and never returns an API key,
a code or customer details. Commercial terms come exclusively from the approved
promotion: active in its finite date window, coupon mode, non-trade, unrestricted
customer and untargeted merchandise, fixed-cart or percentage, one redemption
per customer, finite aggregate redemption count. A percentage promotion also
requires an explicit positive maximum discount. The fixed promotion amount
or lower approved maximum caps its per-order discount. The displayed campaign
monetary ceiling is that per-order maximum multiplied by approved aggregate
redemption count (an upper bound, not reserved budget or guaranteed savings).
Minimum and maximum order values, expiry, first-purchase rule, stacking and
discount caps are shown exactly. Targeted promotions are not commissioned by
this first presentation version; they remain unavailable rather than rendering
opaque eligibility IDs or implying broad use.

GET and PUT of the live-session CUSTOMER_OTP newsletter account resource
return a private/no-store read-only projection, on a coherent identity,
consent and offer snapshot. An available eligible account receives terms
without a code and an opaque revision. If shown, the opt-in echoes that revision;
changed terms or exhausted capacity conflict and require a fresh explicit read.
A generic newsletter opt-in without a displayed offer remains possible. A verified account with current consent receives its own
existing active, unused code only when the exact approved campaign revision
and immutable issuance revision still match. A nullable welcome-specific Coupon
revision is recorded only on issuance; a database guard prevents rewriting its
binding and a partial unique index prevents duplicate welcome grants regardless of
code format. Legacy coupons retain null and their existing behavior. Neither legacy membership nor withdrawal creates
a new coupon. Stale consent, withdrawal, prior use, changed campaign, missing
configuration, depleted capacity and incompatible terms fail closed. A
withdrawal hides the offer/code from this account UI but does not revoke an
already issued coupon at checkout; whether that reward should remain visible
after withdrawal is a separate policy decision before commissioning.
Rejoining cannot create another gift. The customer is instructed to enter
the code into the existing cart coupon field, not a URL. The issuer records
only coupon and promotion IDs; GET is read-only and idempotency stores only
the consent acknowledgement, never the code.

Issuance does not reserve aggregate capacity, change prices/orders or consume
a redemption. The existing checkout engine is authoritative for code ownership,
eligibility, min/max spend, stacking, remaining capacity and redemption. The
existing promotion version is mutable; after any admin rule/activation change,
new issuance and display fail closed until the version is approved again.
Already-issued welcome codes retain their original revision and cannot be
priced or newly reserved under edited terms, even after reapproval. Existing
order redemption snapshots, cancellation and refund handling are unchanged.
Commissioning must explain that changed terms invalidate the old code. The existing lifecycle returns capacity
after cancelled/expired reservations or full paid refunds (partial refunds
retain usage); do not promise lifetime single use without an explicit owner
policy.

Before activation: owner approves promotion terms, cap/total count, expiry,
eligibility and refund/withdrawal policy. Controlled browser acceptance with
the production display flag/approved campaign under isolated fixtures is
required; no real customer or SMS send without authorization. Automatic SMS is additionally default-off. Commission only after a real marketing line and message copy are approved: set `NEWSLETTER_WELCOME_SMS_ENABLED=true` and `NEWSLETTER_WELCOME_SMS_APPROVED_CONSENT_VERSION` to the approved consent version. The same fresh opt-in transaction creates one outbox entry for the newly issued coupon, with the coupon ID and consent generation, never the code or mobile in the queue. Existing memberships are not backfilled. At claim the worker rechecks active verified identity, exact consent generation, approved promotion revision and unused eligible coupon. The code is resolved for the marketing request only; the standard unsubscribe footer, global daily/frequency limits and delivery reporting apply. Queue entry expires within one hour or earlier promotion expiry. Suppressed, rejected and ambiguous sends are not retried or relabeled as success. The account code remains available independently while valid. Admin readiness indicates configuration approval, not line acceptance or handset delivery. No email service.

## Loyalty next boundary

Earning and reversal are currently projected from verified payment/refund outbox
events. The existing LoyaltyEntry ledger is append-only and deduplicated on
event/kind; it does not represent reserved/spent points or lot-based expiry.
Adding redemption requires approved point-to-IRR conversion, cap/stacking,
reservation on checkout and release on expiry/cancel, payment confirmation,
refund semantics (including refunds of already-spent awarded points),
serialization against concurrent orders and the existing immutable accounting
invariants. Expiry and tiers require the owner to select lifetime/net or current
balance semantics, actual durations and thresholds, and define treatment of
existing balances. No monetary conversion or tier/expiry default is assumed.
