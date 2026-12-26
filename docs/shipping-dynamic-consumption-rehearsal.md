# Inactive synthetic checkout rehearsal
This changes an internal CheckoutService seam, not a public V2 route, and will
only run when a synthetic shipping-quote implementation explicitly supplies an
acknowledgement recorder AND NODE_ENV=test and SHIPPING_DYNAMIC_CONSUMPTION_TEST=1
and the actual PostgreSQL connection is 127.0.0.1 with the exact named
shipping_dynamic_consumption_test database. The existing v1 path is unchanged.
The proposed immutable notice table is an SQL example applied only by the
dedicated acceptance test, not an application migration or public notice policy.

Real PostgreSQL acceptance uses measured synthetic SKUs, packaging and reviewed
manual tariff only; no real orders, physical dispatch, cash or external calls.
It exercises exact V2 acknowledgement, rejects missing/changed notice and old
checkout consumption, binds actor and acknowledgement to the same order/quote
transaction, and preserves separately promised free delivery. A fault during
acknowledgement insertion rolls back the entire existing checkout transaction.
Two fixtures have PENDING_PAYMENT status; no payments, invoices or shipments.
The synthetic policy explicitly makes no future fee promise.

Production is not enabled: real notice policy approval, reconciliation workflow,
public versioned route, customer presentation, data retention review including
quote pruning, migration/rollback review, exact authorization and independent
Codex/staging acceptance are prerequisites. A production acknowledgement is
not consent to additional charge.
