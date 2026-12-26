# Inventory cost ledger commissioning and scope

This runbook describes the **review candidate**, not current production authority.
The operator must not turn on the posting gate until the independent review,
exact release CI and explicit production approval are complete. No historical or
production financial data was inspected to prepare this guide.

## What the current implementation can safely commission

The versioned method selector at Admin → Settings → Inventory cost method
(`/settings/inventory-cost`) is separate from cost posting. FIFO and moving weighted
average can be selected with fresh staff MFA, an auditable reason, and optimistic
revision matching. Choosing a method does not activate valuation.

The scoped posting panel requires current `STAFF_MFA`, fresh authentication,
`settings.manage`, `reports.read`, `inventory.read` and `pricing.read`. Select actual
warehouse ID, warehouse location ID, and product-variant ID. Preview is bounded
and does not post; review the exact IRR strings and the returned revision.

An initial opening is permitted **only** for a genuinely clean scope: an existing
inventory balance with zero on-hand, zero available, zero reserved, and no
historical physical movements. A pre-existing scope with movements, even if
currently depleted, remains blocked until an opening evidence workflow exists.
An existing stocked scope may not be made eligible by deleting data, creating
compensating fake movements, changing SKU/location identifiers, or setting stock
or costs to zero. Do not book duplicate receipts to manufacture an opening.

After a legitimate zero opening, only attributable purchase receipt and matching
sale consumption movements may be posted. The exact current stock quantity must
reconcile with the movement chain; unsupported returns, transfer, stocktake or
adjustment events block. The preview shows incremental acquisitions/COGS and
remaining value for the single scope, not an enterprise financial report.
Confirmation is optional, requires fresh MFA and the exact reviewed fingerprint.
If a request's result is ambiguous, reload current evidence rather than posting
new data or forcing a duplicate. The immutable ledger preserves prior amounts.
Changing the selected method does not rewrite existing postings; already opened
scopes must finish the old revision at an actual reconciled empty cutoff.

## Commissioning existing stock: explicit blocker

Current code does **not** implement a non-zero opening workflow. The existing
purchase receipt evidence proves a historical acquisition price/quantity, not
which exact units remain on hand. Stocktake records prove a count, not the
purchase price or remaining acquisition lots. Catalog costPrice, sale price,
unverified spreadsheets, the earliest retained movement, and aggregate receipt
amounts alone do not prove an opening amount. Do not infer the opening from them.

Before a future non-zero opening is approved, operations/accounting must:

1. Export a read-only list of actual warehouse/location/variant balances and scope IDs,
   including active reservations, and resolve real count/quantity discrepancies through
   the authorized stocktake process; do not make a stock adjustment merely to bypass
   the costing gate. Reconcile with orders and purchase receipt history at a defined
   accounting cutoff.
2. Collect actual supplier purchase invoices/receipt references, original acquisition
   dates, exact received quantities and actual purchase cost in integer IRR. Verify the
   outstanding quantity and cost basis **per scope**. For FIFO retain the ordered
   remaining lot quantities and unit/total costs; for moving weighted average retain
   reconciled total quantity and total value. A historical receipt can be consumed
   already or transferred; its full quantity is not automatically opening stock.
3. Identify unknown/unattributable items, unsupported transfer/return/adjustment
   events and incomplete records; exclude them from valuation and resolve by approved
   accounting evidence. Do not enter zero or a guessed price. Preserve all prior
   paid orders, invoices and physical inventory history.
4. Obtain an authorized accounting review of the initial cutoff, evidence and method;
   do not retrospectively change any previously issued financial records.
5. A subsequent development phase must add a versioned immutable opening evidence
   record (scope, cutoff, physical count/stocktake and source references, FIFO lots or
   moving weighted pool, exact amount, auditor/approval), enforce double-use,
   permission, MFA, audit, idempotency, ledger concurrency and quantity reconciliation
   in PostgreSQL, and associate post-cutoff movements only. Any change in source
   evidence or balance before commit must invalidate the review. Migrations,
   forward-only recovery, actual PG and user-facing contract tests, and an isolated
   staging rehearsal are required before enabling the gate.
6. Only after that feature is implemented and actual evidence accepted may the
   operator post a non-zero opening and use its cost as the basis for future COGS.
   A non-zero opening must never be treated as new receipts or prior sales COGS.

Until these prerequisites are met, existing stocked scopes **cannot** be
financially commissioned by the current UI. Their normal operational inventory,
orders, invoices and paid sales continue unchanged with valuation off.

## Gate and release discipline

The checklist is not production activation authorization.
`INVENTORY_COST_POSTING_ENABLED` is default-off by absence; the code only allows
posting when explicitly set to the exact string `true`. Any actual production
configuration change is separate from source deployment and requires owner
approval, environment-specific verification, and checked backup/recovery. The
isolated test suite uses a disposable database name ending in `_test`, not live
inventory. No external invoices are fabricated in testing.
