# Newsletter welcome coupon foundation

This release adds the internal issuance transaction, **not a live customer offer**. Do not enable the feature until the owner approves the campaign terms and a customer-facing delivery/read path is independently reviewed and accepted.

The default configuration is disabled (also explicit in the example environment files). All four
must be explicitly configured for issuance:

- `NEWSLETTER_WELCOME_COUPON_ENABLED=true`
- `NEWSLETTER_WELCOME_APPROVED_CONSENT_VERSION` equal to the current approved SMS newsletter consent version
- `NEWSLETTER_WELCOME_PROMOTION_ID` equal to the ID of an existing manually approved coupon promotion
- `NEWSLETTER_WELCOME_APPROVED_PROMOTION_VERSION` equal to the exact canonical positive integer version reviewed and approved for that promotion. Admin rule/activation changes increment the version; new issuance fails closed until approved again.

The normal newsletter SMS policy must also be ready. A fresh SMS opt-in with a
verified active account and correct consent generation can create a single
customer-bound, single-capacity coupon in the same serializable consent transaction.
Existing membership is not backfilled, withdrawal is not blocked, and rejoining
or changing campaigns does not create another gift for the same customer.
The configured promotion itself must be active, non-trade, customer-unrestricted,
coupon mode, fixed-cart or percentage, explicitly finite in time and aggregate
redemption budget, and limited to one redemption per customer. Its pricing
terms, targets, purchase floor and first-purchase policy are configured in the
existing promotion editor, without guessed monetary or duration defaults. Account-level
eligibility is checked against the same reserved/confirmed redemption and prior
order states as checkout. Issuance does not reserve remaining promotion budget;
cart targets, spend thresholds, aggregate capacity and eligibility are rechecked
at redemption. Never promise guaranteed redemption based on issuance alone.

The coupon's deterministic code is internal, bound to the customer by
the existing coupon engine. Audit records contain only coupon/promotion IDs,
not code, phone, or message. Coupon creation does not consume a promotion
redemption or modify balances/orders. The existing checkout/payment/refund
redemption lifecycle remains authoritative. This change does not send an SMS
and does not expose a claimed coupon in the customer interface.

Before activation: approve the actual promotion amount, eligibility, minimum
spend, ceiling, expiry and budget; add verified-account coupon visibility and an
approved consent-compliant delivery path (with separate SMS delivery evidence);
run live acceptance only with owner authorization. Disable the welcome promotion
in the existing admin flow to stop already issued coupons; disabling issuance
alone stops new coupons, not redemption of previously issued ones. Existing coupon redemption uses the current promotion version; before activation define how edits to an already-issued offer are handled (freeze the promotion or explicitly deactivate/recommission it). The existing redemption lifecycle restores capacity after a cancelled reservation or full paid refund (partial refunds keep it consumed). This foundation does not impose a different welcome-specific refund or lifetime-use rule; owner approval is required before representing it to customers as lifetime single use.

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
