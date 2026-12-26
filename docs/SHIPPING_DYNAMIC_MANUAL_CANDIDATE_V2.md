# Inactive manual dynamic quote candidate

This is an internal-only implementation checkpoint. There is no mounted V2 checkout route,
no notice acknowledgement, no active provider or real tariff data, and no order consumption.
The current v1 adapter rejects dynamic markers even when the old fixed amount happens to
match; database deferred constraints still protect rollback to an older binary.

`SHIPPING_V2_DYNAMIC_ENABLED` defaults OFF. An explicit value `true` requires the server-configured
single lower-case non-pickup method code (`SHIPPING_V2_DYNAMIC_METHOD_CODE`) and origin IDs
(`SHIPPING_V2_ORIGIN_PROVINCE_ID`, `SHIPPING_V2_ORIGIN_CITY_ID`). Missing/invalid configuration
is fail-closed. These variables are deliberately not added to deployment configuration. **Do not
enable** until the approval/acknowledgement, client, release and operational workflows are proven.
If eventually enabled, legacy quotes for the designated method are omitted, not replaced by a
fixed fallback. Other existing fixed methods remain unchanged with a valid configuration.

The guarded reader requires exact current approved tariff and package family heads, not older
fallback revisions. It verifies measured and cost-evidenced packages, exact method revision,
current geography version AND authoritative PostgreSQL geography snapshot SHA, exact routes,
carrier rules/limits, positive integer grams and millimetres, and explicit tariff components.
It uses bounded single-parcel proof and exact BigInt IRR; this initial candidate supports only
verified standard individual PIECE SKUs, not LONG/HEAVY/BULKY/FRAGILE/RESTRICTED/FREIGHT_ONLY,
factory packs, cartons, unverified measurements, or multiparcel fulfillment. All unsupported
cases remain unavailable; unknown costs and stale approvals never become zero or fixed rates.

An internal writer requires explicit quote/notice capability versions 2/1 and normalizes the
existing checkout address, loads the authenticated customer's cart, computes the current price
and promotion evidence, and writes quote + typed evidence in one serializable transaction.
The V2 fingerprint binds current geography content hash, exact current SKU and promotion
versions, tariff/package/method revisions, money, physical measurements, and original issue
instant/expiry (15 minutes or shorter tariff validity). The persisted geography hash is bound
through its fingerprint and sealed tariff revision. Revalidation reloads authoritative cart
and pricing in the caller's serializable transaction and never restarts the TTL. It compares
stored typed evidence and does not authorize an order or additional charge.

Before a real release: implement audited tariff approval/retirement workflow with verified
commercial evidence; provision measured real SKU/package/geography facts; wire dedicated V2
contract with notice acknowledgement and atomic consumption/order evidence link; ensure
free-guaranteed shipping and customer-approved cost-difference workflow; integrate real
web/mobile clients; run isolated real PostgreSQL/CI/Codex/staging tests. No live provider API or
paid-order edits, no automatic charging, no customer promise of a later automatic adjustment.

## Disposable committed acceptance probe

`apps/api/prisma/shipping-dynamic-candidate.committed.test.ts` with the separate
`vitest.shipping-dynamic-candidate.config.ts` exercises the actual quote writer
and revalidation against real PostgreSQL, with no mocks. It is intentionally not
part of the ordinary unit or fixture-rollback integration config because it
commits synthetic immutable records and, for rollback fault injection, creates
and removes a test-only evidence-insert failure trigger.

The probe refuses all DBs except a fresh database named
`shipping_dynamic_candidate_test` on explicit TCP loopback `127.0.0.1`, with
`NODE_ENV=test` and `SHIPPING_DYNAMIC_COMMITTED_TEST=1`; do not use a development,
shared, staging-data or live database. Provision an empty, disposable Postgres
database, migrate it with the recovered schema without application seeds, then:

```sh
# Environment supplied to the isolated job only; password chosen for fixture DB.
export DATABASE_URL=postgresql://app:app@127.0.0.1:55434/shipping_dynamic_candidate_test?schema=public
export NODE_ENV=test SHIPPING_DYNAMIC_COMMITTED_TEST=1
pnpm --filter @iranyaragh/api exec prisma migrate deploy
pnpm --filter @iranyaragh/api exec vitest run --config vitest.shipping-dynamic-candidate.config.ts
```

Actual PostgreSQL 16.16 run: all 129 recovered migrations and the committed
probe passed. It checks atomic quote+evidence commit, deliberate evidence-write
failure rolls back the first insert, measured volume/weight and exact tariff
breakdown, original capped expiry, owner invalidation, current method/approved
tariff eligibility, same-version geography content hash invalidation,
cart-version and SKU-attestation invalidation, preserved alternate fixed
preview, and explicitly classified synthetic mixed dry/restricted liquid goods
despite an actual automatic free-shipping promotion. It creates no Order,
Payment, Shipment, InvoiceDocument, StockReservation or consumed quote; it
does not contact a carrier. The test enables the server flags only within its
own process and restores them.

**CI/rehearsal proposal:** a separate disposable PostgreSQL 18 service job with
this distinct database name (runner loopback port 55434; synthetic credentials,
no production secrets, carrier credentials, public port exposure, or deployment
permissions; PostgreSQL image digest pinned consistently with the existing
database CI). Install the exact frozen workspace and generated Prisma client,
apply the migrations as shown, execute the separate Vitest config, verify the
job's service is destroyed afterwards. A new isolated service is required for
each run; never reuse the committed fixture database. The normal regression CI
remains unchanged. Actual PG18 acceptance plus independent Codex review and
isolated staging still gate public integration.
