# Current implementation and release boundaries

Release checkpoint updated **2026-12-13** for Commerce V2. The November SEO
checkpoint below and older dated registers remain historical evidence. This page
is a dated capability summary, not a live health dashboard.

## Evidence levels

| Level                                   | What it proves                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Local source / open PR                  | A candidate exists; merge, runtime and provider outcomes remain unproven                                  |
| Required PR checks                      | The exact head passed its configured automated checks                                                     |
| Merged main + Publish Images            | Exact-SHA release artifacts exist when publication succeeds                                               |
| VPS deployment verification             | Selected/running image SHA, migrations, readiness and real HTTPS were checked                             |
| Controlled operator/provider acceptance | Real authentication, external delivery/payment and reconciliation were exercised with authorized evidence |

A green build does not prove handset delivery, paid money, correct warehouse
counts or successful editorial writes. Publish Images can fail even when PR CI
passes: the container context must include build-time test imports.

## Implemented source capabilities

| Capability         | Current behavior / reference                                                                                                                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public storefront  | Next server rendering, fixed canonical origin, real catalog projections, scroll reset, RTL/mobile layouts and configured branding/contact surfaces                                                                                                                               |
| Branding/contact   | Verified deployment configuration drives public contacts. The wordmark is used on identity surfaces such as header/footer; descriptive/legal business text and SEO identity remain meaningful text                                                                               |
| Help               | `/help` and topic pages, contextual page helper and protected Admin enable/disable setting                                                                                                                                                                                       |
| Custom doors       | Editable catalog/materials; Decofix configuration; manufacturing choices and four custom hole distances; full final-balance payment; [contract](CUSTOM_DOOR_ORDERS.md)                                                                                                           |
| Promotions         | Campaign/coupon rules, server repricing, reservation/confirmation/release/refund accounting; [contract](PROMOTIONS.md)                                                                                                                                                           |
| Sessions           | Separate staff/customer cookies, encrypted bounded same-attempt refresh recovery, live revocation/permissions and staff activity keep-alive; [contract](AUTH_CONTRACT.md)                                                                                                        |
| Blog               | Draft/review/publication/archive, scheduling, revisions, redirects, protected editor, real image metadata, RSS, public structured data and conditional header/drawer/home/footer discovery links; [contract](BLOG.md)                                                            |
| SEO                | Canonicals, Organization/WebSite, Product/Offer, collection/breadcrumb/article data, image metadata, dynamic sitemaps and page/discovery checkers; [plan and implemented slices](SEO_GEO_AI_DISCOVERY_PLAN.md)                                                                   |
| Commerce/inventory | Existing server-priced checkout, immutable stock/financial movements, verified provider reconciliation and owned order/invoice/report surfaces; domain contracts remain authoritative                                                                                            |
| Order returns      | Staff-recorded returns of paid orders: only in-person handover, within 2 business days from invoice issuance; shipped orders are ineligible under `returns-v2`. Existing `returns-v1` records retain settlement; manual refund recording, database-enforced invariants, admin on/off switch (off by default); **source only, not deployed or accepted**; [contract](RETURNS.md) |
| Automatic invoices | Default-off setting: paid orders (earlier and new) get their store invoice issued and published to the customer by the existing audited commands; customer copy and PDF layout v4 show no tax; **source only until deployed and enabled by an operator**; [ADR-0036](adr/0036-automatic-invoice-issuance.md) |
| Newsletter         | Unavailable UI only. Backend subscription, verified consent, delivery and welcome-coupon workflow are [planned](NEWSLETTER_PLAN_FA.md)                                                                                                                                           |

No first article is automatically authored. An empty blog is deliberately a real
404 with no footer/sitemap listing; the feed can return an empty RSS document.
The requested public test article remains planning scope, not a publication claim.

## Runtime evidence and indexing

### Latest verified Commerce V2 checkpoint — 2026-12-13

- [PR #607](https://github.com/Hordekiller/Iraniyaragh/pull/607), release SHA `17e14b17846f0e5475c8ed4043b6e938c0b3f2ba`,
  replaced `dd674207eacb4ef9841cc00f4ba71c52736e2d3b`. Exact-main CI (including E2E)
  and image publication passed. On the VPS, all six application services used the
  expected SHA; the public edge, storefront, Admin and API were healthy, and both
  workers were running. The deployment log and migration check recorded all five
  release migrations. Home, shop and the Admin entry returned HTTP 200; API
  readiness reported database up. These checks do not prove a paid checkout or the
  authenticated end-to-end operation of every feature.
- Released scope: destination-aware shipping estimates and city/province rules;
  a read-only campaign simulator; server-priced tiered and private trade estimates;
  bulk SKU entry for approved trade accounts; project duplication and an updated
  comparison/quick-buy flow; separate shipping-discount amounts in checkout and
  invoices. The bulk SKU flow adds to cart; it is not order placement.
- A separate operator action published delivery-reference version 1 (31 provinces,
  1,481 cities), then saved and enabled the existing free-shipping campaign
  for **Tehran city and Karaj city only**, on baskets strictly above 20,000,000
  toman (`200000001` rial inclusive in Admin), with the original end date
  (2026-12-22). No tariffs were changed. See [promotion operations](PROMOTIONS.md#destination-aware-free-shipping).
- Torob: its seller dashboard showed **54 crawled products**, with sampled rows
  awaiting category approval; public listing was not verified. Local channel
  settings store onboarding status, catalog examples and an optional public merchant
  reference; they do not push catalog, stock or price to Torob. Consent-based source
  tracking is a separate setting. No public shop identifier was verified.
- Full bundles, mature CRM/loyalty, AI/image search and Android/provider acceptance
  are not delivered by this release. See the [Commerce V2 audit](COMMERCE_V2_AUDIT.md).

### Historical SEO rollout checkpoint

A verified historical deployment checkpoint for PR #517 is
`d7f19c247cdb0b2d83a486f3b19f922f1a630b46`: fresh database/media backups were restored
in isolated scratch targets, the blog migration/baseline were applied, all 10
application/infrastructure services were healthy and public HTTPS passed. Five
public SEO pages and browser checks passed with no page-check errors/warnings.

That full sitemap audit then found missing seller Organization URLs in three
sampled product pages (11 pages, four shards, 19 URLs). PR #518 supplies the
canonical seller identity and regression; PR #519 supplies the checker file
needed by container typechecking. Their acceptance requires successful exact-main
image publication, deployment and a repeated full discovery audit. The historical
checkpoint above must not be used as a live release pointer.

Read the current VPS checkout, configured IMAGE_TAG and selected/running images
using the [operations procedure](OPERATIONS.md). Private operator release records
contain the actual backup/restore, runtime and audit evidence; never commit their
secrets, customer data or database/object exports.

`APP_ENVIRONMENT=production` enables eligible public discovery. The `.staging.yml`
filename does not force noindex. Account/cart/payment and Admin pages retain their
private/noindex behavior; protected actions still require server authorization.
Changing indexing does not prove or replace real payment/SMS acceptance.

## Open acceptance and planned scope

- Complete and record full discovery acceptance on the actual deployed seller fix.
- Set `PRODUCTION_WEB_ORIGIN` and enable the existing scheduled GitHub production
  audit only after that full audit passes; an unset variable means it is inactive.
- Exercise the editorial workflow with a real authorized operator before claiming
  production authoring acceptance. The public test article remains a plan.
- Newsletter: decide channel, consent flow, offer constraints and send budget;
  implement and verify the real backend/provider flow before enabling the UI.
- Paid-order returns exist in source ([RETURNS.md](RETURNS.md)) but need deployment and operator acceptance. Linked invoice corrections, remaining Merchant/feed
  and IndexNow/content-lifecycle work and applicable field/provider acceptance
  remain separate from the delivered foundations.
- Local/unmerged work, including files in another agent's worktree, is not main
  or runtime evidence. Read current GitHub state before reconciling those features.

## Documentation map

- [Index](README.md) and [maintenance policy](DOCUMENTATION_MAINTENANCE.md)
- [Operations](OPERATIONS.md), [deployment runbook](../infrastructure/docker/RUNBOOK.md)
- [Testing](TESTING.md), [security](SECURITY.md), [domain invariants](FOUNDATION.md)
- [Newsletter/test-article plan in Persian](NEWSLETTER_PLAN_FA.md)
- [Local MCP guide in Persian](../MCP_GUIDE_FA.md)
