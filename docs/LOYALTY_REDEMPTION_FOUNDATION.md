# Loyalty redemption foundations (inactive)

The existing loyalty balance is the sum of append-only LoyaltyEntry points
(PURCHASE, PURCHASE_REVERSAL, REFERRAL, REFERRAL_REVERSAL). These rows are
backed by live payment outbox events; paid/refunded order evidence remains
unchanged. The new pure quote module is intentionally not registered as an
API or integrated into checkout: it neither reserves nor spends points.

A future authoritative checkout transaction may use the pure module only
with current server-side ledger balance, separately persisted outstanding
point holds, requested points, and eligible goods subtotal after the
approved promotion stacking rule. All inputs and arithmetic are bounded
integer points/IRR. Requests above available points, minimum threshold,
approved percentage cap (rounded down), absolute cap, or eligible subtotal
are rejected rather than silently altered. Negative ledger debt and
inconsistent holds fail closed.

Explicit configuration is required; omission disables the planner:

- LOYALTY_REDEMPTION_ENABLED must equal true.
- LOYALTY_REDEMPTION_POLICY_REVISION and LOYALTY_REDEMPTION_APPROVED_REVISION
  must be equal explicit revisions.
- LOYALTY_REDEMPTION_IRR_PER_POINT: whole positive IRR per point.
- LOYALTY_REDEMPTION_MINIMUM_POINTS: whole positive minimum redemption.
- LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: whole positive per-order cap.
- LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: positive per-order percentage cap in
  basis points, at most 10000.

There are no commercial defaults. Even if these environment values were
set, this code alone cannot influence checkout, billing, invoice, or payment.

## Before implementing persistence

The owner must approve conversion, minimum, caps, promo stacking, points
earning on discounted orders, expiry, whether existing points are
grandfathered, and refund/debt handling. Tier thresholds must specify
whether they use current balance, lifetime awarded points or net eligible
paid purchases (with refund effects); no thresholds or durations are assumed.

A reservation model needs immutable policy revision/rate snapshots and
unique order/command evidence, with server-side ownership, a serialized
customer lock shared with payment/refund award projection, aggregate balance
minus all active holds, an order snapshot and explicit reservation lifecycle.
Reserve in the same transaction that binds quote/cart/order financial totals;
confirm only recorded payment; release once on verified cancellation/expiry;
handle late settlement and partial/full refunds without duplication.
No paid-order amount, invoice or existing loyalty history may be rewritten.
Linked earning lots (including source reversal and prior spending) are
necessary before expiration can be applied fairly; zero historical backfill
without a deliberate owner decision. Preview alone is not a reservation.

Required independent integration tests: concurrent orders against one
balance; changed pricing/policy and expired quote; order expiry and payment
attempt; duplicate and late payment; partial/full refund and award reversal
after spending; tenant/customer ownership; integer/cap/stacking acceptance;
order↔payment↔invoice parity and migration rollback evidence. Tier and
expiry behavior require additional deterministic time-bound and historical
ledger tests. All uncommissioned controls remain inactive.
