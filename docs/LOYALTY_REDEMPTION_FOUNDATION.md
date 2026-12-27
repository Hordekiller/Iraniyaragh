# Percentage redemption

The customer can opt into exactly one approved tier for a fixed shipping
quote. No tier, rate, minimum, stacking rule, cap or historical balance is
seeded. The staff settings page requires settings.manage, fresh MFA to save,
an expected revision and an idempotency key. Each approval appends a revision.
The latest disabled revision blocks new holds. An independent server switch
`LOYALTY_PERCENT_REDEMPTION_ENABLED` defaults off. Only an authorized live
payment configuration can commission this feature. Never switch a test
deployment to live payments to exercise it. Tests use a disposable database
and a simulated payment provider.

## Terms for explicit approval

- Set points for each offered integer percentage from 1 through 10, a positive
  whole-IRR global cap and a minimum eligible goods amount in IRR (explicit zero allowed).
  Each tier may optionally have its own lower positive whole-IRR cap; omitted
  caps retain the global cap and do not change historical policy fingerprints.
  A capped discount still costs the tier's displayed points.
- NONE rejects stacking with any promotion discount. AFTER_PROMOTIONS applies
  the percentage to goods after item discounts. Excluded variants disqualify
  the entire basket. Shipping never earns a redemption discount.
- The amount is the lesser of the approved effective tier/global cap and eligible goods multiplied
  by the percentage, divided by 100 and rounded down to whole IRR. No
  zero discount or nonpositive payable is accepted.
- Only MANUAL_REVIEW for both partial and full refunds and
  NO_AUTOMATIC_EXPIRY for earned points are supported. Explicit staff acceptance
  is required. Unsupported modes fail validation. No automatic restoration,
  deletion, expiry of earned points or recalculation of historical invoices.
  Order reservation expiry is independent of these policies.
- Cart and account offers are advisory. Checkout recomputes in the existing
  serializable order transaction, binds the customer, cart version, lines,
  shipping quote and full tier revision, then creates the hold with the order.
  An omitted redemptionKey preserves ordinary checkout. A changed key cannot
  replay a prior command. The invoice uses the existing global goods discount
  allocation and preserves the separate shipping discount. The browser's
  pre-order printout is unavailable during a selected redemption.
- Apply the forward migration first. Disable new redemption and let existing
  holds settle on this compatible release before considering application
  rollback. Older clients may omit redemption. Older servers cannot resolve
  percentage holds. Retain all accounting evidence.
- Per-tier ceilings are optional for compatibility with existing approved
  revisions. Migration `20261227130300_loyalty_percentage_tier_caps` must be
  applied before the new settings API is used. Older application versions
  reject revisions containing per-tier ceilings, so do not roll back to
  one while such a revision is current. Disable new redemption, resolve
  existing holds and use a forward fix; if an application rollback is
  necessary, first append an explicitly approved disabled revision without
  per-tier ceilings using the compatible version. Keep all prior revisions
  and settlement evidence. No settings are seeded or enabled by migration.
- The existing Android checkout remains compatible when no redemption key
  is supplied; native selection/display is a separate parity task.

## Earlier fixed-rate planning notes

The following documents the prior private fixed-rate planner and design
history. Those environment variables cannot commission percentage checkout.

# Loyalty redemption foundations (inactive)

The account balance subtracts reserved and consumed points once from the sum of append-only LoyaltyEntry points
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

The additive migration `20261226110000_loyalty_reservation_persistence`
and the internal `loyalty-redemption-persistence.ts` implement a first
durable reservation boundary. Nothing registers those functions with an
endpoint, checkout or payment workers.

- `LoyaltyRedemptionPolicySnapshot`: immutable revision, canonical digest,
  exact numeric terms and creation timestamp. SQL independently verifies
  the digest and bounds; updates and deletes are refused. The caller must
  still obtain owner-approved environment terms, not merely a matching hash.
- `LoyaltyRedemptionReservation`: one row per order, composite FK to
  Order(id, customerId), approved revision/digest FK, immutable checkout
  fingerprint, points/rate/eligible goods/discount/pre- and post-loyalty
  payable. Positive Int64 values and exact arithmetic/state combinations
  are checked; terminal payment ID is unique. Row deletion and changes
  other than the one RESERVED → CONSUMED/RELEASED transition are forbidden.
  A consumed row is the permanent debit evidence for this boundary;
  an active row is only a hold. No duplicate ledger row is needed for
  consumption. Existing award history is untouched.
- The adapter and trigger check order ownership, unpaid reservation status,
  order totals, exact policy cap, absence of unprojected live payment/refund
  evidence for buyer or referred customers (including dead letters), and
  balance net of all reserved/consumed rows. It requires a Serializable
  transaction, existing order advisory lock and customer row lock. State
  transition requires exact live payment, existing verified outbox event,
  or persisted order cancellation/expiry transition. Exact replays do not
  add charges; state compare-and-set and evidence uniqueness provide the
  final guard.
- Future expiry and refund restoration need a separate append-only movement
  table and attributable earning lots. Current authoritative balance for the
  persistence boundary is existing award entries minus CONSUMED rows; available
  subtracts RESERVED rows too. Until account projection is updated to use
  that balance and synchronized with every award/refund writer, activation
  remains prohibited. The existing customer account API and paid order
  flows are unchanged.
- The SQL lock does not make the existing asynchronous refund projector
  synchronous. Refund recording and inviter/buyer locking must still be
  coordinated before checkout can call this adapter. Do not interpret
  passing isolated concurrency tests as full checkout/payment acceptance.

### Implemented settlement and readiness

The cancellation command and expiry worker release an existing hold in the
same transaction as the cancellation transition. A failed release prevents
the cancellation from committing. Verification consumes an existing hold
after the PAID transition and outbox insert. A conflicting proof produces
a payment audit marker for review. Late payment on a cancelled order follows
the existing reconciliation path. Staff refund recording adds a review
marker to the original refund audit and never converts cash to points.
No public checkout command creates a hold. The accounting and allocation
work below remains required before checkout registration.

The admin policy GET includes bounded blocker codes. A customer can see an
informational level only under a separately approved display policy. Set
`LOYALTY_DISPLAY_TIERS_ENABLED=true` only with explicit authorization.
`LOYALTY_DISPLAY_TIERS_JSON` is the exact UTF-8 JSON array containing
`display-only-current-available-points-v1`, a revision string, and a list
of strictly increasing pairs of decimal point strings and unique labels.
`LOYALTY_DISPLAY_TIERS_APPROVED_REVISION` must match the revision and
`LOYALTY_DISPLAY_TIERS_APPROVED_SHA256` must match the exact UTF-8 bytes
of the JSON. Reapprove changes using a new revision. The account computes
the highest qualifying label at read time using posted points including
referrals and reversals, minus consumed and held points. It may move down
immediately. No label below the first threshold, no spending benefit and
no stored tier history. Do not approve this version for another metric.

### Checkout activation checklist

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
   Consume the loyalty reservation at that same atomic boundary, after the
   verified outbox event is inserted and under acquired customer locks,
   with the exact verified payment evidence. Replayed PAID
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

Public redemption and point expiry remain unavailable. Benefit-bearing tiers are unsupported. The persistence adapter and migration have been
rehearsed independently, but actual checkout wire-up, coordinated refund/award writers and approved commercial terms
remain commissioning requirements.

### Isolated migration and rollback acceptance

The migration is additive: two new tables, two enums, indexes, foreign keys,
checks and guards. No existing row or payment/invoice amount is updated.
The exact prior 138 migrations applied in a newly initialized PostgreSQL
16.16 database; Prisma CLI 6.19.3 reported no baseline drift. The 139th
migration applied to that same baseline and the resulting schema matched
the revised Prisma data model with no drift.

Hosted integration CI creates a dedicated database and passes LOYALTY_REHEARSAL_URL. The account checks verify a held amount stays debited on consumption and becomes available on release.

Opt-in `loyalty-redemption-persistence.integration-spec.ts` requires
NODE_ENV=test, LOYALTY_RESERVATION_DB_REHEARSAL=true and a dedicated
localhost database named loyalty_test. It uses synthetic data only, and
is not run against the shared integration database or production.
Five acceptance cases passed on real PostgreSQL 16.16 via an independent
Node harness executing the exact source/spec test bodies with a cached
Prisma 6.19.3 client (raw queries against the new schema). Verified:
concurrent holds cannot overspend, disabled/stale policy rejected, exact
reserve/consume replay, forged settlement blocked, evidence-backed
cancellation and expiry, late settlement reconciliation, foreign ownership,
unprojected and dead-lettered inviter/referral refund blocking, terminal
row immutability and checkout-transaction rollback. Prisma generation and
the repo's hosted Vitest pipeline remain separate acceptance gates.

Rollback before activation means leave the additive schema installed and
disable/unregister the feature; old code does not reference the new tables.
The test proves a failed checkout transaction cannot retain a new hold.
Do not drop these tables or triggers after any reservation exists: a
consumed row is financial evidence. If an empty-schema rollback is truly
required in a disposable environment, first verify both tables are empty,
then remove the newly introduced tables/guards/types in reverse dependency
order and compare against the exact previous schema. No destructive rollback
is automated. The dedicated fixture DB contains synthetic immutable rows
and is discarded as an entire database, never by deleting individual
financial records.

Remaining end-to-end acceptance tests: concurrent actual checkout orders against
one balance; changed pricing/policy and expired quote; order expiry and payment
attempt; duplicate and late payment; partial/full refund and award reversal
after spending; simultaneous redemption versus committed but unprojected or
failed refund; inviter redemption versus referred-customer reversal; policy
revision reuse with changed terms; zero-payable handling; tenant/customer
ownership; integer/cap/stacking acceptance;
order↔payment↔invoice parity and migration rollback evidence. Tier and
expiry behavior require additional deterministic time-bound and historical
ledger tests. All uncommissioned controls remain inactive.
