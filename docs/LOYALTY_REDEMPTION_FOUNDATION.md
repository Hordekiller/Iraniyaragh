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
- LOYALTY_REDEMPTION_APPROVED_TERMS_SHA256 must equal the SHA-256 digest of
  the canonical JSON array [\"loyalty-redemption-v1\", revision, IRR per point,
  minimum points, maximum discount IRR, maximum discount bps], with each
  numeric field encoded as a decimal string. No value is provided by default.
- LOYALTY_REDEMPTION_IRR_PER_POINT: whole positive IRR per point.
- LOYALTY_REDEMPTION_MINIMUM_POINTS: whole positive minimum redemption.
- LOYALTY_REDEMPTION_MAX_DISCOUNT_IRR: whole positive per-order cap.
- LOYALTY_REDEMPTION_MAX_DISCOUNT_BPS: positive per-order percentage cap in
  basis points, at most 10000.

There are no commercial defaults. Even if these environment values were
set, this code alone cannot influence checkout, billing, invoice, or payment.
Equal revision strings alone are insufficient. The planner additionally
requires an exact digest of the approved numeric terms, which binds all four
numeric fields and the revision. This is a consistency guard, not an owner
signature: a privileged operator can replace both values. Every change to rate,
minimum, caps or stacking rules needs a new revision; before activation,
persist the complete approved terms (including business policy below)
immutably and compare their canonical fingerprint in the checkout transaction. Reject stale quotes rather than accepting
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

## Transactional persistence contract

The reservation module now provides an executable state machine for
RESERVED → CONSUMED or RELEASED, bound to customer, order, checkout
fingerprint, policy revision/digest, exact points, conversion rate, discount
and expected payment. It produces hold and ledger deltas, not writes.
CONSUME decreases holds and ledger by the same points; RELEASE decreases
holds only; evidence-matching replays are no-ops. A verified late payment
after an already released cancellation returns reconciliation only, never a
second debit or re-acquisition of points. Zero-payable orders currently fail
closed. A conflicting state must be escalated without hiding verified money.

Required persisted model (not a migration in this PR):

- Immutable policy version: revision PK, full canonical approved terms,
  digest UNIQUE, actor/time/audit evidence, explicit activation state.
- One reservation per order: order FK/PK, matching customer FK, checkout
  fingerprint, immutable policy FK/digest, rate, positive points, discount
  and positive payable BigInt IRR, explicit state, payment ID UNIQUE only
  for consumed state, release reason only for released state. Enforce
  discount = rate × points, discount + payable ≤ signed Int64 (avoid SQL
  multiplication overflow with numeric operands), valid state/nullable
  combinations and no changes to immutable fields after insertion.
- Append-only movement table (separate from existing LoyaltyEntry, whose
  non-null eventId FK and four existing enum kinds cannot represent
  arbitrary expiration): consume, explicit approved refund restoration,
  expiry, and linked source lot allocation. Positive/negative sign and
  kind constraints; unique order/settlement evidence for consumption,
  unique refund+allocation and expiry+lot evidence for subsequent movements.
  Existing award history remains untouched. Balance = sum of existing
  award entries + new point movements; active holds = sum of RESERVED
  rows for the customer. Derived balances are not writable API fields.
- Persist transition + signed ledger movement in the same transaction with
  a state compare-and-set and evidence uniqueness; a zero-row update
  requires a re-read/replay or conflict, never a second append. Do not
  reuse expiring HTTP idempotency records as permanent financial keys.

### Exact wiring against current source

1. `CheckoutService.createForUser` already claims an idempotency record,
   validates shippingQuoteId/cartId/cartVersion/address and recalculates
   item/shipping promotions inside a Serializable transaction. Add explicit
   requestedPoints, quoted discount and approved policy digest to the
   authoritative server quote and checkout fingerprint; bind cart version
   and quote ID, reject stale quote, do not trust browser values. If owner
   allows stacking, eligible goods = subtotal − priced.result.itemDiscount
   (shipping is not eligible); payable before loyalty = subtotal + shipping
   − priced.result.totalDiscount. If approved stacking excludes a promotion
   or product, compute actual eligible line allocations, not a guessed cap.
   Under customer lock, reconcile all affected refund/award evidence, read
   balance and active holds, run the planner, and write the reservation
   with the DRAFT order, promo holds and inventory holds in that transaction.
   Include loyalty in financial evidence, order totals, invoice allocations,
   checkout response, Android contract and payment-initiation amount. Update
   dynamic and fixed quote validation together or keep unsupported path off.
2. `PaymentVerificationService.applyVerified` already takes the order
   advisory lock, validates amount == order.grandTotal and records verified
   payment/order transitions before confirming promotions and inventory.
   Consume the loyalty reservation at that same atomic boundary, under
   acquired customer locks, with verified payment evidence. Replayed PAID
   settlement must return the recorded result, not debit again. Its
   `settleAfterCancellation` branch records money for operations without
   fulfillment; do not re-consume a released hold, and retain reconciliation.
   Payment verification truth must remain durable even in a data inconsistency;
   define and test a dedicated reconciliation path before commissioning.
3. `OrderCommandService.cancel` and `expireOrder` already use the same
   advisory order lock and release inventory/promotions in a Serializable
   transaction. Release the loyalty hold adjacent to those calls. Expiry
   already excludes any order with a payment attempt; never free a hold
   solely because a wall clock elapsed while the payment remains ambiguous.
4. `AdminPaymentRefundService.record` replays idempotency first, locks the
   order, then records a refund row, updates refundedAmount, applies promo
   refund policy and emits PAYMENT_REFUNDED. Coordinate affected customer
   lock(s) and either synchronous award/reversal calculation or explicit
   authoritative reconciliation before any other reservation. Add exact
   per-refund redemption restoration only after owner chooses line-level
   allocation and full/partial restoration policy. A refund cannot return
   more actual money than was paid; points are not cash. No historical
   discount, invoice or settled amount can be rewritten.

### Expiry and tier commissioning

Expiry requires attributable earning lots with earnedAt and approved
expiryAt, allocation rows for consumption and restoration, and per-lot
unspent balance net of all reversals. A signed policy must select lifetime
or fixed duration, calendar/time basis, referral inclusion, whether historical
points are grandfathered, and an allocation strategy. A worker must lock the
customer and avoid expiring held units; expiry is a permanent deduplicated
movement, not a deletion. No current-lot age or retroactive expiry is inferred.

Tier evaluation needs immutable approved ordered thresholds, exact metric
(current available points / lifetime gross points / net verified spending),
evaluation period, downgrade and refund behavior, and effective times.
Persist metric evidence and versioned tier transitions only after choosing
these terms. Expose expiry and tier state only when the real persistence
and projection are verified, never a guessed badge or expiry date.

Neither redemption, expiry nor tiers is registered as a live endpoint or
active feature by this PR. The reservation state machine is testable in
isolation, but atomic persistence, migrations and actual checkout wire-up
remain commissioning requirements.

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
