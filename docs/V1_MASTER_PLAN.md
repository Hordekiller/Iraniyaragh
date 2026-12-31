# V1.0 Master Plan — ایرانی یراق

> **2027-01-01 delivery update:** [Verified current release, outstanding work and acceptance boundaries](RELEASE_CHECKPOINT_2027-01-01.md). Use this newer dated checkpoint for current delivery status; older scope and acceptance requirements remain applicable.

> Documentation review: **2026-11-07**. [Current implementation and release boundaries](CURRENT_STATE.md) is the starting point. Source, CI, published images, deployed SHA and operator/provider acceptance are separate evidence levels. Dated sections below preserve their original checkpoint and do not assert current VPS parity.

> **Historical evidence — 2026-10-28:** source and verified VPS `92b23a43aa095a563d798712d24d1ffdf8020f14`.
> [Release reconciliation](V1_RECONCILIATION.md) and [issue register](V1_ISSUE_REGISTER.json)
> distinguish implementation, deployed code, operator acceptance and post-V1 scope.
> Combined main CI, Sonar, audit, exact-SHA publication, restored backup and six-service
> runtime/digest/HTTPS checks passed. Full V1 is **not accepted**; no v1.0.0 tag exists.
> Older dates/status rows below are historical; accepted domain requirements remain.

## Current implementation and release boundary — 2026-10-28

The reconciliation owns current execution and evidence. This document preserves accepted outcome/exit criteria below. Current main includes stocktake, credit, invoice policy/drafts/issuance/publication/private PDF, report exports and public rendering/discovery. Remaining engineering and real-world acceptance stay explicit in the issue register. Historical contributor allocations and unchecked old absence rows are not current instructions.

## Historical planning checkpoint and accepted V1 requirements

Last updated: 2026-09-27

`SOLO_CRITICAL_PATH.md` is the active V1 delivery sequence. The owners, duration
estimates and three-lane method below describe the earlier two-contributor plan;
capability and release acceptance requirements still apply.
The current merged baseline and next issue are in `SOLO_CRITICAL_PATH.md`;
the bullets below are retained as a dated historical snapshot where they
contradict the 2026-09-27 checkpoint.

This is the V1 release checklist. The complete expansion scope and mandatory
implementation method—including post-V1 operations and growth—live in
`COMMERCE_EXPANSION_PLAN.md`. If issue decomposition changes, every V1 capability
must remain traceable to that plan's capability register and acceptance matrix.

Owners: Hordekiller (Platform/API/Data) and Maddyrampant (Product/Web/Admin/E2E).
Dates are sequencing estimates for two consistently available contributors, not
commitments. Re-estimate after each release gate using actual capacity.

## 1. V1 outcome

V1 is complete when a customer can authenticate, browse live products, receive a
server-priced cart, submit a validated address/order, pay through a verified gateway
and track fulfillment; authorized staff can manage catalog, stock, orders, payments
and shipments with audit history; operators can deploy, observe, back up, restore and
roll back the system.

Native mobile, loyalty, reviews, complex promotions, marketplace, full accounting
and dedicated search infrastructure are excluded from V1.

## 2. Current baseline

As of `main@91b7f49`, the verified-payment/Web/Admin foundation through #303,
Fulfillment pick/ready through #308, manual shipment/tracking and staff-attested
delivery through #312, and durable paid/dispatch/delivery SMS attempts through
#314 are merged. No real SMS.ir handset acceptance, live Zarinpal acceptance,
fixture-free staging purchase or production recovery drill has been proven.
Admin Inventory #261 is next. The following older bullets describe the
2026-09-25 baseline and are not the active queue.

- `0.1` foundation is closed; privileged Auth, session and RBAC runtime are merged
  via #109/#111/#150/#158 and #49 is closed; auth-parity follow-ups #186/#188 were
  delivered via #190/#195.
- `0.2` has a merged Catalog/Media foundation: attributes, variants/SKU identity,
  price history, staged import, Admin authoring, live storefront discovery and
  Product Media M1–M5 through #240. Admin-driven publish and production media
  acceptance remain.
- Inventory has the transactional core, warehouse/location, balance/movement/
  adjustment, reservation and transfer HTTP (#222), public availability (#231)
  and batched expiry (#232); #246/#237 adds deterministic Checkout allocation.
  Operator UI, compensation and production worker rollout remain.
- `0.4` has a hardened authenticated Cart runtime through #251: persistence,
  read/add/set/remove APIs, side-effect-free empty reads, scoped 24-hour replay and
  concurrency-safe limits with server pricing. #246/#237 adds Checkout-to-reserved-
  Order creation and transactional outbox persistence, while #247/#238 adds owned
  customer reads and permissioned staff queue/detail. Guest token/merge, live
  clients, Order commands and compensation remain.
- Order creation/read services exist; Payment and Fulfillment remain persistence
  foundations without application workflows.
- Web Catalog/media/availability is live, but Web Cart/Checkout/Orders and Admin
  Inventory/Orders remain fixture/planned surfaces rather than integrated commerce.
- Deployment, provider integrations, monitoring and disaster recovery remain unproven.

See `PROJECT_STATUS.md` for the detailed evidence ledger. Open PR code is never
counted as delivered until it is on `main`.

## 3. Delivery method

Each release gate follows the same order:

1. Resolve policy and external dependency.
2. Merge public contract and migration, if required.
3. Implement backend behavior with authorization/audit/failure evidence.
4. Implement clients against accepted fixtures.
5. Integrate one end-to-end journey with the real API.
6. Run package, database, browser and operational acceptance.
7. Update status and only then close the release gate.

Issue size: `S` ≤ 1 focused day, `M` = 2–3 days, `L` = 4–5 days. Split larger
items. Maintain at most one primary implementation per contributor.

The historical three-lane `AGENT_WORKSTREAMS.md` map is not active. One developer
opens at most one product PR, verifies and merges it before touching the next
schema/contract/OpenAPI/navigation hotspot. The release exit checklist below
still defines what must ship.

## 4. Gate map and dependency chain

| Gate                      |       Estimated duration | Integrated outcome                                     | Depends on                            |
| ------------------------- | -----------------------: | ------------------------------------------------------ | ------------------------------------- |
| `0.1` Foundation/Auth     |        1 checkpoint week | Reviewed production-shaped Auth foundation             | Team/SMS decisions                    |
| `0.2` Catalog             |              2–3 sprints | Publish-to-discovery using live data                   | `0.1`, variants/media/pricing policy  |
| `0.3` Inventory           |                2 sprints | Traceable stock operations and transfers               | `0.1`, catalog SKU, allocation policy |
| `0.4` Selling             |                2 sprints | Server-priced cart, checkout and orders                | `0.2`, `0.3`, shipping quote policy   |
| `0.5` Payment/Fulfillment |                2 sprints | Verified payment, shipment and notifications           | `0.4`, provider decisions             |
| `0.6` Warehouse+          |                2 sprints | Purchasing, stocktake, returns and reports             | `0.3`–`0.5`, return policy            |
| `0.8` Integrated beta     |              1–2 sprints | Complete client journeys and production data rehearsal | All domain gates                      |
| `0.9` Hardening           |                2 sprints | Deployable, observable and recoverable staging         | Deployment/RPO/RTO decisions          |
| `1.0` Launch              | 1 sprint + stabilization | Signed production release                              | UAT and go/no-go                      |

Critical path:

```text
team/provider decisions
  -> Auth acceptance
  -> catalog publish-to-discovery
  -> inventory allocation/reservation
  -> server-priced checkout/order
  -> verified payment/fulfillment/outbox
  -> returns/reconciliation
  -> data rehearsal/UAT
  -> deploy/observe/restore/rollback
  -> launch
```

## 5. Detailed work plan

### Gate `0.1` — Foundation and Auth closure

#### Policy and coordination

- [x] Accept #78: weekly capacity, review SLA, decision owner and release authority
      (accepted via merged #172, 2026-09-12).
- [x] Accept ADR-0011 for the SMS.ir provider boundary via merged PR #116.
- [ ] Admin template entry supports non-secret IDs; activation remains environment-managed.
  See [the acceptance runbook](SMS_IR_STAGING_ACCEPTANCE.md). Preparation is not provider acceptance.
- [ ] #114 remains open for real-account, approved-sender/template and handset
      acceptance. The OTP adapter/admin settings and #314 transactional attempt
      worker are merged; code presence alone is not provider acceptance.
- [x] Close #49 against merged privileged-Auth evidence; reconcile #50/#91 so every remaining criterion has evidence or a named
      follow-up; close obsolete coordination text.

#### Platform/Auth

- [x] Review and merge PR #109: password change, fresh-auth guard, family revocation,
      recovery regeneration, logout-all and concurrent bootstrap.
- [ ] Verify no raw password/TOTP/recovery/OTP/token enters logs, audit or artifacts.
- [ ] Verify development Auth paths fail closed in staging/production.
- [ ] Validate endpoint/error/cookie behavior against `AUTH_CONTRACT.md` and OpenAPI.

#### Product integration

- [ ] Classify every Auth UI path as live, fixture-only or absent.
- [ ] Wire accepted live endpoints for customer/admin paths selected for `0.1`.
- [ ] Prove anonymous, invalid, throttled, expired, replayed, forbidden, logout and
      revoked-session behavior on desktop/mobile.
- [ ] Confirm access token and MFA challenge remain memory-only.

#### Exit evidence

- clean-main lint, typecheck, tests, build, database integration and E2E;
- allow/deny/replay/rate-limit/bootstrap failure evidence;
- merged OpenAPI/Auth/security/operations documentation;
- no unexplained carry-over hidden under the word “complete”.

### Gate `0.2` — Catalog, pricing, media and public discovery

#### Contract and policy

- [ ] Decide category depth/cycle/archive behavior.
- [x] Decide product attributes, variants, required SKU fields and import format
      (ADR-0013 and #179–#184).
- [ ] Define price history, effective dates, discount/rounding and public money shape.
- [x] Define media types, byte/dimension limits, validation, ordering, alt text,
      presigned expiry and orphan cleanup (`PRODUCT_MEDIA_SPEC.md`).
- [x] Define public product detail and availability summary contracts; broader SEO
      delivery remains #122–#130.

#### API/data

- [x] Review/merge PR #103 Category/Brand/Product/SKU foundation.
- [ ] Add missing SKU lifecycle and product-detail behavior.
- [ ] Implement price history/effective-price service with snapshot-ready output.
- [x] Implement image media metadata and presigned upload confirmation/cleanup
      boundary; video processing and production acceptance remain.
- [x] Add public detail/search/filter/pagination and bounded projections.
- [x] Add validated import dry-run, row errors, idempotency and audit (bounded
      parser via #183 and staged dry-run → commit flow via #184; parity closed via
      #189/#199/#200).

#### Admin/web

- [ ] Category and brand list/form/archive screens.
- [x] Product/SKU/attribute/import and Product Media Admin authoring slices are merged;
      a single Admin-driven wizard/publish acceptance journey remains.
- [ ] Publish/unpublish/archive confirmation and permission states.
- [x] Replace Catalog sellable fixture data with typed API reads by default; explicit
      fixture flags remain for tests/local use.
- [x] Product listing/detail/search routes and failure states use the live adapter.
- [x] Product/VideoObject client-side structured data and responsive gallery merged;
      SSR/canonical/sitemap/feed remain open.

#### Required tests

- hierarchy cycle/depth; slug/SKU uniqueness; archive/reference behavior;
- allow/deny and actor audit; draft/cost/internal-field opacity;
- BigInt boundaries and price effective-date/rounding cases;
- malicious/oversized media and abandoned upload;
- pagination/filter/sort bounds and query-count review;
- draft → SKU/price/media → publish → public discovery E2E.

#### Exit

An authorized operator publishes a valid SKU with effective price/media and a
customer discovers the same live data. No production sellable path uses fixtures.

### Gate `0.3` — Warehouse, ledger, reservations and transfers

#### Policy/contract

- [ ] Define warehouses/locations, inactive behavior and operator permissions.
- [ ] Define reason codes and approval rules for receipts/adjustments.
- [ ] Decide reservation TTL, allocation order, backorder rule and clock ownership.
- [ ] Define transfer request/approve/dispatch/receive/cancel transitions.
- [ ] Define reconciliation fields, filters and export limits.

#### API/data

- [x] Protected warehouse/location CRUD.
- [x] Protected balance/movement reads using safe projections.
- [x] Receipt/adjustment commands mapped to authenticated actor and request ID.
- [ ] Reservation expiry batching is merged via #232; production scheduling,
      retry/poison handling, metrics and dead-letter behavior remain.
- [x] Transfer state machine with source/in-transit/destination ledger effects.
- [ ] Reconciliation/exception query and bounded export boundary.

#### Admin

- [ ] Warehouse/location and permission-aware navigation.
- [ ] Balance and immutable movement views with filters.
- [ ] Receipt/adjustment forms with reason, confirmation and conflict recovery.
- [ ] Reservation visibility and transfer activity timeline.
- [ ] Operator exception/reconciliation view.

#### Required tests and exit

- allow/deny, missing reason, idempotent replay/conflict, stale version and rollback;
- parallel receipt/reserve/transfer/expiry without negative or duplicate effects;
- exact ledger/reference/audit reconciliation;
- E2E operator receipt, adjustment and complete transfer.

Exit: every physical change is immutable, authorized, idempotent where retryable and
reconcilable to actor and business reference.

### Gate `0.4` — Cart, checkout and order operations

#### Policy/contract

- [x] Decide guest Cart/account merge and idle TTL (ADR-0015); runtime remains.
- [x] Define supported address fields and Iranian validation/postal policy (ADR-0015).
- [x] Define shipping quote ownership and stale/expired behavior (ADR-0015).
- [x] Define Checkout repricing/idempotency authority; customer messaging remains UI work.
- [ ] Define cancellation windows and reservation compensation.

#### API/data

- [x] Authenticated Cart persistence and add/set/remove commands (#241–#244), plus
      side-effect-free reads, scoped retention and concurrency hardening (#251);
      guest token/TTL and login merge remain.
- [x] Cart responses are server-priced and accept no client totals; Checkout
      repricing/stale-price enforcement is merged through #246/#237.
- [ ] Address CRUD with ownership/privacy rules.
- [x] Checkout orchestration: reprice, recheck, reserve, snapshot and create exactly
      once (#246/#237).
- [ ] Order command service over accepted state machines and append-only transitions.
- [x] Transactional outbox persistence foundation (#246/#237); dispatch remains.
- [ ] Cancellation/timeout compensation.
- [x] Customer order and staff queue/detail/timeline read APIs (#247/#238); actions
      remain command scope.

#### Web/admin

- [ ] Cart drawer/page, quantity validation and price/stock conflict recovery.
- [ ] Address book and accessible checkout stepper.
- [ ] Confirmation, history, detail and status timeline.
- [ ] Admin queue, filters, detail, timeline and permission-aware commands.

#### Required tests and exit

- manipulated totals, duplicate/offline retry, expired session, stale price/stock;
- parallel checkout for scarce stock; illegal state changes; cancel compensation;
- immutable historical product/customer/price snapshots;
- live browse → cart → checkout → order and admin processing E2E.

Exit: one client submission produces at most one correctly priced order and
reservation, with controlled and auditable transitions.

### Gate `0.5` — Payment, fulfillment, shipping and notifications

#### Decisions

- [ ] Select payment provider/sandbox and document signature, verify and refund APIs.
- [ ] Select shipping methods/geography/pricing and tracking ownership.
- [ ] Define notification events/templates/consent and provider outage policy.

#### Platform

- [ ] Provider interface, deterministic fake and one sandbox adapter.
- [ ] Initiation/return/callback/server verification with amount/order matching.
- [ ] Idempotent duplicate callback handling and manual reconciliation command.
- [ ] Full/partial refund boundary with remaining-limit and audit evidence.
- [ ] Shipment/package/tracking lifecycle linked to fulfillment, not order state.
- [ ] Transactional outbox + BullMQ workers, bounded retry, dead letter and replay tool.

#### Product

- [ ] Redirect/result/retry customer experience.
- [ ] Accounting evidence/reconciliation/refund admin UI.
- [ ] Pick/pack/ship and tracking admin workflow.
- [ ] Customer tracking and notification status/preferences.

#### Security/failure tests and exit

- forged signature, wrong amount/order, duplicate and reordered callbacks;
- provider timeout/unknown result/reconciliation and duplicate refund;
- shipment transition and notification retry/dead-letter behavior;
- sandbox purchase → payment → pick/pack/ship → tracking E2E.

Exit: duplicates and forged callbacks create no financial effect; payment, inventory
and fulfillment reconcile independently.

### Gate `0.6` — Purchasing, stocktake, returns and reporting

- [ ] Supplier lifecycle/permissions and purchase order approval.
- [ ] Partial receipt connected to the inventory ledger.
- [ ] Stocktake snapshot, count, review, approve and adjustment.
- [ ] Return inspection with restock/damaged/reject outcomes.
- [ ] Refund linkage without collapsing payment and return states.
- [ ] Low-stock, order-aging, payment and inventory exception reports.
- [ ] Queued, bounded, permission-checked exports with expiry and PII controls.
- [ ] Admin workflows and barcode/keyboard operator boundary.

Exit: purchase, count and return effects reconcile to immutable stock and financial
references; historical records cannot be destructively deleted.

### Gate `0.8` — Integrated beta and launch data

- [ ] Remove/disable prototype-only behavior from production routes.
- [ ] Complete customer profile/address/order/return journeys.
- [ ] Complete admin user/role/permission/audit/settings/system-health journeys.
- [ ] Cover loading, empty, error, conflict, retry and success states.
- [ ] WCAG 2.2 AA manual + automated audit; RTL/Jalali/currency/browser matrix.
- [ ] SEO/crawl/sitemap/content/image/performance pass.
- [ ] Catalog/customer/stock import dry-run, validation and reconciliation.
- [ ] Operator/customer help, UAT scripts and support escalation.

Exit: representative staging users complete all critical journeys with approved
production-like data and no fixture dependency.

### Gate `0.9` — Production hardening and recovery

- [ ] Production images, immutable artifacts and staging/prod isolation.
- [ ] Automated deploy and rollback with migration forward-fix procedure.
- [ ] Bounded trusted-proxy, CORS, rate/request/file/secrets/PII controls.
- [ ] Query/index/load tests and web performance budgets.
- [ ] Structured metrics, error tracking, queue/database dashboards and alerts.
- [ ] Backup schedule/retention/encryption and recorded restore drill against RPO/RTO.
- [ ] Payment/inventory incident and reconciliation runbooks.
- [ ] Dependency/license/vulnerability review and provider-failure tests.

Exit: both contributors can independently deploy, diagnose, reconcile, restore and
roll back staging; alerts are deliberately triggered and observed.

### Gate `1.0` — Launch and stabilization

- [ ] Business UAT with severity triage and signed acceptance.
- [ ] Final import rehearsal and signed stock/catalog counts.
- [ ] Domains, TLS, secrets, providers, monitoring and contacts configured.
- [ ] Release notes, freeze scope, go/no-go and rollback triggers recorded.
- [ ] Production deploy, migrations and read-only/controlled smoke.
- [ ] First supervised order/payment/fulfillment with full reconciliation.
- [ ] Daily payment/inventory/order reconciliation during stabilization.
- [ ] Backup freshness and post-launch restore evidence.
- [ ] Close severity-1/2 defects; triage growth work separately; tag `1.0`.

## 6. Global Definition of Done

Every applicable work item needs:

| Concern           | Required evidence                                          |
| ----------------- | ---------------------------------------------------------- |
| Behavior          | Acceptance scenario linked to issue/PR                     |
| Contract          | DTO/shared type/OpenAPI and stable errors                  |
| Authorization     | explicit allow and deny tests                              |
| Validation        | invalid, empty, boundary and hostile input                 |
| Data              | forward migration/data impact and recovery plan            |
| Transaction       | boundary, rollback and partial-failure proof               |
| Retry/concurrency | idempotency and race tests for critical mutations          |
| Audit/privacy     | safe actor/action/reference; no secret/PII leakage         |
| Observability     | useful redacted context and operational signal             |
| UX                | loading/empty/error/conflict/success, responsive and RTL   |
| Accessibility     | keyboard, focus, labels, semantics and contrast            |
| Verification      | narrow checks, affected-package checks and integrated test |
| Documentation     | status, domain contract and runbook updated                |

## 7. Decision register

Resolved:

- modular monolith; ledger-based inventory; integer Rial; self-hosted admin assets;
- one `User` principal/Customer profile boundary;
- separate order/payment/fulfillment states;
- Auth browser transport/security contract;
- current admin table/form strategies;
- team capacity/release authority (#172, 2026-09-12);
- product variants/SKU identity and import columns (ADR-0013 via #176/#177,
  2026-09-12; import format + staged flow delivered via #183/#184).
- guest Cart/login merge direction, guest idle TTL, reservation TTL and
  all-or-nothing deterministic allocation (ADR-0015; runtime remains incomplete).

Open before dependent work:

- SMS, payment and shipping providers/policies (#114 remains the sole SMS accept);
- location priority/backorder and production reservation-worker policy;
- guest Cart identity/privacy lifecycle beyond the accepted ADR-0015 merge rules;
- price/discount/tax/invoice detail (per-accountant verification required);
- staff approvals/four-eyes; returns/damaged stock;
- deployment/RPO/RTO/retention/budget.

## 8. Progress and governance

At every weekly checkpoint record main SHA, merged outcomes, open-PR outcomes,
carried work/reason, verification, blockers/owners, actual capacity and confidence.
At every gate close, the non-author independently verifies the integrated exit
scenario. Scope may be reduced only from deferred V1 features; correctness,
authorization, audit, payment/inventory reconciliation and recovery gates are not
negotiable schedule buffers.
