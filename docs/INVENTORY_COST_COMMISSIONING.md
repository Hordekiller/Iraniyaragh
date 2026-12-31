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

A clean-scope opening is permitted for an existing inventory balance with zero
on-hand, zero available, zero reserved, and no historical physical movements.
Alternatively a pre-existing scope may be opened only through the narrowly
evidenced historical opening described below.
An existing stocked scope may not be made eligible by deleting data, creating
compensating fake movements, changing SKU/location identifiers, or setting stock
or costs to zero. Do not book duplicate receipts to manufacture an opening.

After a legitimate zero opening, only attributable purchase receipt and matching
sale consumption movements may be posted. The exact current stock quantity must
reconcile with the movement chain. Reservations and releases must not change physical
stock; receipt quantities for a purchase order item must reconcile across all
locations. Receipt and sale-consumption audit evidence is required for ongoing
postings as well as historical opening. Unsupported returns, transfer, stocktake or
adjustment events block. The preview shows incremental acquisitions/COGS and
remaining value for the single scope, not an enterprise financial report.
Confirmation is optional, requires fresh MFA and the exact reviewed fingerprint.
If a request's result is ambiguous, reload current evidence rather than posting
new data or forcing a duplicate. The immutable ledger preserves prior amounts.

Use the read-only **تاریخچه ثبت‌های قطعی هزینه** panel on the same page to view
earlier postings by descending sequence (20 at a time), including the method
revision and exact IRR. Current physical quantity is shown separately and never
claimed to be a live or reconciled asset valuation. The history is readable
under the same four permissions and fresh staff MFA, even while posting is off.
This report does not create entries or approve a new posting.
Changing the selected method does not rewrite existing postings; already opened
scopes must finish the old revision at an actual reconciled empty cutoff.

## Commissioning existing stock: supported receipt-and-sale history

The candidate supports a narrow first non-zero opening from verifiable history,
not from a manually entered opening price. It also permits depleted legacy
scopes if their complete history is verified the same way. All of these
conditions must hold:

- The accounting operator has independently verified the source documents and
  attests that the retained history is complete from zero.
- The scope has no active reserved quantity. Every retained physical movement
  is an actual receipt or an actual attributed sale consumption, ordered without
  ambiguity and reconciled exactly from zero to the current on-hand.
- Every receipt has an immutable purchase receipt line, reference, recorded PO
  cost and matching receipt audit; every sale has a unique matching consumed
  order reservation and consumption audit. No arbitrary amount or allocation
  is accepted from a staff request.
- A real completed stocktake item in that exact scope has zero discrepancy,
  no stock adjustment movement, counted and approved actors, and a matching
  approval audit. Its count equals actual on-hand and covers all historic
  movements: no physical movement may follow the count before the opening.
- The selected method is applied only to the **carry-forward** cost of stock
  still present. Opening acquired amount equals the remaining asset basis and
  historic COGS is zero. No historical sales or receipt financial entries are
  rewritten or posted retrospectively. Future supported movements consume
  the resulting FIFO lots or weighted pool, retaining exact rounding remainder.

### Operator steps

1. Review the method and all original acquisition and sales records. If the
   history is incomplete or ambiguous, do not approve.
2. Run an authorized stocktake in the actual scope. Resolve real discrepancies
   operationally; a discrepancy adjustment is not an acquisition cost source.
   Keep the scope stable until the review and opening approval are finished.
3. On the completed, discrepancy-free count detail, financial operators with
   the required permissions can copy the warehouse, location, variant and
   stocktake-item identifiers from the cost evidence column.
4. Open Settings → Inventory cost method. Choose the approved method. Provide
   the scope and stocktake item identifier in the scoped review panel, and
   affirm the actual complete history. Review the exact server preview.
5. The default-off gate prevents posting. Once separately authorized, fresh
   MFA approval of the exact reviewed fingerprint can create one opening.
   A changed balance, receipt or count source invalidates the preview; repeat
   the authorized count/review as necessary. A successful response shows the
   stored opening. Leave the stocktake identifier empty for subsequent postings.

## Existing stock with missing evidence: explicit blocker

A historical receipt is not itself proof that its items remain today.
Stocktake records prove a count, not acquisition cost. Catalog costPrice, sale
price, unverified spreadsheets, the earliest retained movement, and aggregate
receipt amounts alone do not prove an opening amount. Legacy stock with manual
opening balances, unsupported adjustments/transfers/returns, missing receipt
or consumption audits, or unexplained quantities remains blocked. Never infer
or manufacture that basis.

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
5. Where complete existing receipt/sale history cannot be independently
   verified, a subsequent evidence-import feature is required: immutable source
   invoices/lots actually attributed to remaining stock (not arbitrary prices),
   an independently approved reconciled opening cutoff, nonduplicated evidence,
   precise FIFO lots or weighted pool, and ledger/MFA/audit/concurrency controls.
   No such arbitrary historical evidence import is available in this candidate.
6. Only after one of the supported evidence paths and real accounting review
   succeeds may the operator post a non-zero opening as carry-forward basis.

Scopes without complete historical source evidence **cannot** be financially
commissioned by the current UI. Normal operational inventory, orders, invoices
and paid sales continue unchanged with valuation off.

## Gate and release discipline

The checklist is not production activation authorization.
`INVENTORY_COST_POSTING_ENABLED` is default-off by absence; the code only allows
posting when explicitly set to the exact string `true`. Any actual production
configuration change is separate from source deployment and requires owner
approval, environment-specific verification, and checked backup/recovery. The
isolated test suite uses a disposable database name ending in `_test`, not live
inventory. No external invoices are fabricated in testing.

## Private cost coverage (read-only)

The Admin Inventory Cost Method settings expose a bounded warehouse coverage
report. Select a real warehouse (optionally one variant); the report lists up
to five existing warehouse/location/variant balances at a time, including
inactive locations or products with inventory. Each page uses one database
read snapshot and the same existing receipt, sale-consumption, source-audit,
policy revision and balance checks used by the scoped posting preview.

- **Current posting**: an immutable posting whose quantity and evidence still
  reconcile to the current balance.
- **Verified preview**: the existing scoped FIFO/moving weighted-average
  candidate passed all evidence checks but has not been posted.
- **Evidence required**: a missing or unsupported opening/receipt/movement,
  stale posting, or inconsistent scope. All current units in that scope remain
  unvalued and the amount is absent (not zero). No known lot is guessed from a
  page of receipts or the current catalog purchase cost.

Posted and provisional IRR subtotals are separate and cover **only that page**.
Do not add them across refreshed pages as if they were one atomic inventory
valuation. Each item's quantities apply only to its actual inventory unit; no
cross-product unit total is generated. No approval token or history attestation
is accepted or returned. The endpoint has no posting or financial mutations
and requires fresh staff MFA plus all four existing cost-report permissions.
Existing posting enablement, evidence rules, historical opening procedure and
global disabled-valuation contract remain unchanged. Only a reviewed and
accepted cost-ledger commissioning can activate financial posting.
