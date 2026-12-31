# Current implementation and release boundaries

> **2027-01-01 delivery update:** [Verified current release, outstanding work and acceptance boundaries](RELEASE_CHECKPOINT_2027-01-01.md). Use this newer dated checkpoint for current delivery status; older scope and acceptance requirements remain applicable.

The 2026-11-07 SEO review remains a historical checkpoint. This **2026-12-29**
commerce update covers [main at 04c2501f](https://github.com/Hordekiller/Iraniyaragh/tree/04c2501f556b316491593adb8a0ee49077520c21).
See [December evidence](COMMERCE_AUDIT_HISTORY.md) for the 13 December #607 and
15 December #617 checkpoints and the separate acceptance issues #620–625.

## Evidence levels

| Level                                   | What it proves                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Local source / open PR                  | A candidate exists; merge, runtime and provider outcomes remain unproven                                  |
| Required PR checks                      | The exact head passed its configured automated checks                                                     |
| Merged main                             | The source exists at the identified commit                                                                |
| Signed publication                      | Verify the successful Publish Images run, signed manifest and image digests for that exact commit          |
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
| Order returns      | Staff-recorded returns of paid orders: only in-person handover, within 2 business days from invoice issuance; shipped orders are ineligible under `returns-v2`. Existing `returns-v1` records retain settlement; manual refund recording, database-enforced invariants, admin on/off switch (off by default); [contract and acceptance](RETURNS.md) |
| Automatic invoices | Default-off setting: paid orders (earlier and new) get their store invoice issued and published to the customer by the existing audited commands; customer copy and PDF layout v4 show no tax; **source only until deployed and enabled by an operator**; [ADR-0036](adr/0036-automatic-invoice-issuance.md) |
| Newsletter         | [SMS subscriptions](../apps/api/src/modules/notifications/newsletter.service.ts) require a verified mobile number and current consent. Email is unavailable. The [welcome coupon](NEWSLETTER_WELCOME_COUPON_FOUNDATION.md) is separately gated and off by default. |
| Public introductions | [#766](https://github.com/Hordekiller/Iraniyaragh/pull/766) adds draft, publish and restore at `/settings/public-content` for [seven introductions](../packages/contracts/src/page-intro.ts) only. These cover Terms, About, Contact, Help, checkout Help, payment Help and returns Help. |
| Android and GA4    | [Android payment return](ANDROID_PAYMENT_RETURN.md) still requires authenticated server verification. The [GA4 funnel](GA4_FUNNEL_ROLLOUT.md) requires consent and verified settlement for purchases. Device testing and Google receipt require separate evidence. |

No first article is automatically authored. An empty blog is deliberately a real
404 with no footer/sitemap listing; the feed can return an empty RSS document.
The requested public test article remains planning scope, not a publication claim.

## Runtime evidence and indexing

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
- Verify approved SMS settings, budget, opt-in, withdrawal and provider delivery
  separately. A saved preference alone cannot establish delivery.
- Track staff return acceptance under [#348](https://github.com/Hordekiller/Iraniyaragh/issues/348).
  Public guidance alone establishes neither activation nor a completed refund.
- Linked invoice corrections, remaining Merchant/feed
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
