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
integer points/IRR. Requests below the minimum threshold or above available points,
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
Equal revision strings are only a configuration consistency check, not
cryptographic approval or proof of immutable terms. Every change to rate,
minimum, caps or stacking rules needs a new revision; before activation,
persist the approved terms immutably and compare their canonical fingerprint
as part of the checkout transaction. Reject stale quotes rather than accepting
a quote produced under previously approved terms.

## Before implementing persistence

The owner must approve conversion, minimum, caps, promo stacking, points
earning on discounted orders, expiry, whether existing points are
grandfathered, and refund/debt handling. Tier thresholds must specify
whether they use current balance, lifetime awarded points or net eligible
paid purchases (with refund effects); no thresholds or durations are assumed.

A reservation model needs immutable policy revision/rate snapshots and
unique order/command evidence, with server-side ownership, aggregate balance
minus all active holds, an order snapshot and explicit reservation lifecycle.

The current `LoyaltyProjector` runs inside the asynchronous
`OutboxConsumerService` transaction: it locks the buyer Customer row and
recalculates purchase points from the verified payment's amount minus
refunds, then may write a referral credit/reversal to a different (inviter)
customer. That buyer-only lock is insufficient for future redemption.
All ledger writes and holds must serialize on their actual affected customer
rows, including both buyer and inviter in deterministic lock order.
An asynchronous projector may lag committed refunds or dead-letter events;
a balance check under a customer lock alone cannot make that stale balance
authoritative. Coordinate refund recording with reservation, and either
project reversals synchronously in the same transaction or fail closed until
all relevant authoritative reversal evidence, including referral effects,
has been reconciled. Pending/dead-lettered reversals cannot be ignored.
Design a consistent lock order across order, payment, customer and outbox
transactions, with bounded retry for serialization/deadlock conflicts.

Reserve in the same transaction that binds quote/cart/order financial totals;
confirm only recorded payment; release once on verified cancellation/expiry;
handle late settlement and partial/full refunds without duplication. An
explicit financial snapshot must separate merchandise, other discounts,
loyalty discount, shipping, actual payment and refund amounts. The existing
purchase earning formula uses verified net payment (not eligible goods
subtotal); a revised goods-based formula or earning on redeemed amounts
requires policy and evidence changes. Decide whether a zero-payable order
is permitted; it must not be sent through a gateway path requiring a positive
payment, and needs separate verified settlement evidence if supported.
No paid-order amount, invoice or existing loyalty history may be rewritten.
Linked earning lots (including source reversal and prior spending) are
necessary before expiration can be applied fairly; zero historical backfill
without a deliberate owner decision. Preview alone is not a reservation.

Required independent integration tests: concurrent orders against one
balance; changed pricing/policy and expired quote; order expiry and payment
attempt; duplicate and late payment; partial/full refund and award reversal
after spending; simultaneous redemption versus committed but unprojected or
failed refund; inviter redemption versus referred-customer reversal; policy
revision reuse with changed terms; zero-payable handling; tenant/customer
ownership; integer/cap/stacking acceptance;
order↔payment↔invoice parity and migration rollback evidence. Tier and
expiry behavior require additional deterministic time-bound and historical
ledger tests. All uncommissioned controls remain inactive.
