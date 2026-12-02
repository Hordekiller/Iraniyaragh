# Production SEO remediation — 2026-12-01

This branch starts at `origin/main` (`fac516f`). The December 1 OpenSEO crawl covered 50 HTTP 200 pages, of which 46 were indexable. The connected Search Console property is `sc-domain:iraniyaragh.com`. Its Iran-filtered web performance window of November 1–28 included one click each on `/category/sliding-door-mechanisms` and `/category/tools-accessories`; impressions alone are not evidence of a valid destination. Live requests to `iraniyaragh.com` timed out from this development environment, so no post-change production result is claimed.

## Legacy URL decision log

The old `/category/:slug` route already issued a 308 for a current category slug or ID. It now also resolves aliases created by subsequent category renames, and checks that the final category is indexable before redirecting directly to `/categories/:current-slug`. The alias is recorded in the same database transaction as the rename. A URL without a verified, relevant published destination stays 404. No unverified historical URL is backfilled into the alias table.

| Legacy URL | Evidence and disposition |
| --- | --- |
| `/category/tools` | No verified equivalent in the current seven-category OpenSEO sample or repository migrations. Keep 404 until catalog ownership confirms an exact successor. |
| `/category/sliding-door-mechanisms` | Search Console shows one Iran click and a 404 crawl on December 1; its referrer is `/category/sliding-door-hardware`. No current equivalent confirmed. Keep 404. |
| `/category/tools-accessories` | Search Console shows one Iran click and a 404 crawl on December 1; its referrer is `/category/tools`. No current equivalent confirmed. Keep 404. |
| `/category/wood-effect-cabinet-wrap` | No current equivalent confirmed. Keep 404. |
| `/category/cabinet-handles` | Search Console shows an impression, but no current category equivalent confirmed. Keep 404. |
| `/category/concealed-closet-handles` | Search Console shows impressions, but no current category equivalent confirmed. Keep 404. |
| `/category/doors-locks` | Search Console reports a 404 crawl on December 1. `/categories/cabinet-drawer-locks` is live, indexed and specifically covers cabinet and drawer locks; that narrower scope does not establish equivalence to all door locks. Keep 404 pending catalog evidence. |
| `/category/door-guide-hardware` | No current equivalent confirmed. Keep 404. |
| `/category/steel-sliding-door-hardware` | No current equivalent confirmed. Keep 404. |

The existing successful same-slug legacy redirects remain. Before adding an alias for any old URL, staff should verify the old category's product scope against the proposed published category, record the evidence, and test a single 308 followed by a 200 canonical page.

## Metadata and editorial review

The old fallback took the first 180 characters of rendered product copy. The new fallback extracts safe plain text, keeps Persian Unicode and ZWNJ, selects a complete short sentence where available, and adds the product name, optional stored brand, purchase context, and the store identity once. Existing `seoDescription` and `seoTitle` overrides remain first in precedence. The bulk preview uses the same generator for missing product descriptions, keeps its digest, optimistic version check, idempotency and audit, and proposes shorter category/brand descriptions. It does not write until an authorized admin applies an exact preview.

Synthetic example using the unit fixture (not a published product): before `لولای آرام‌بند برای درب کابینت است...` cut at 180 characters; after `لولا مدل ۱۲؛ برند معتبر؛ لولای آرام‌بند برای درب کابینت است؛ مشخصات و قیمت در ایرانی یراق.` The wording is derived only from the fixture's name, brand and sentence.

The six titles flagged by OpenSEO were reviewed individually as editorial candidates. All six live pages returned 200 and had one H1 in the December 1 crawl. Length alone does not justify changing an override or product name:

| Page | Decision for this branch |
| --- | --- |
| Concealed cabinet hinges category | Current title describes hinge type and base options; retain pending editor review. |
| Drawer slides category | Current title distinguishes ball-bearing, soft-close, magnetic and tandem models; retain pending editor review. |
| Jasco JH1211 hinge | Current title carries model and single-unit sales context; retain pending editor review. |
| LAZIO universal silicone | Current title carries brand, model and 280 ml quantity; retain pending editor review. |
| Mitreapel CA123 AC400 adhesive | Current title identifies both adhesive and spray components; retain pending editor review. |
| Unihopper 95g hinge | Current title is long but carries model, base and 16 mm use; retain pending editor review. |

No production database was available to distinguish authored descriptions from fallbacks or to run a read-only published-row preview. The admin SEO bulk preview is the dry-run surface for selected IDs. Capture its before/after proposals and digest before any production apply. This branch does not overwrite existing published metadata.

## Demo exposure

The guarded seed owns `seed_demo_*` catalog IDs. The historical staging import owns `demo-v1-*` product, category and brand slugs. Production public product lists, filtered lists, search and autocomplete, detail, facets, brand/category lists, shop selections, discovery eligibility and sitemap rows now exclude these explicit markers. Authenticated catalog-read staff use separate admin brand and category lists and a protected category SEO detail endpoint so demo records remain editable without appearing in public responses or public caches. Labelled samples remain visible in development and staging demo environments. Real brands are not classified by their names. Related storefront selections use these public product endpoints. The database rows, stock and order history are untouched. Regression tests cover the query predicates and retention of real shop references. A Merchant feed is not implemented in this repository, so there is no feed projection to change or validate in this branch.

## Structured data and policy blockers

Product and ProductGroup already project actual IRR prices, SKU, availability and verified published review aggregates. The return workflow in `docs/RETURNS.md` is owner-approved in source but explicitly not deployed or accepted, is conditional on in-person handover, and excludes shipped orders and custom doors. Shipping fees and delivery timing vary with the checkout method and have no approved, public, stable policy here. Consequently this branch does not emit `MerchantReturnPolicy`, `OfferShippingDetails` or shared `ShippingService`. Optional Google warnings do not establish facts. Google recommends a shared Organization return policy when one truthful store-wide policy exists; product-level rules are overrides. No such accepted shared policy is available yet.

## Validation and release

- Contracts, API, web and E2E TypeScript checks: passed.
- API and web lint: passed.
- API full unit suite: 193 files, 2,266 tests passed; Node migration/seed tests: 49 passed, 10 skipped.
- Web full unit suite: 91 files, 734 tests passed; runtime asset checks: 9 passed.
- Focused SEO, catalog and discovery tests: passed.
- The production dependency audit passes with patched transitive dependency versions in the lockfile.
- API and web production builds: passed. The API runtime artifact check enforced the existing unbuilt-contract boundary.
- PostgreSQL integration and browser SEO E2E were not run locally because `DATABASE_URL` and `WEB_E2E_REAL_URL` are unset. CI runs both against isolated services; its current results are recorded in the pull request. The E2E suite has an isolated `*_test` database guard.
- Production sitemap index, gzip shards, robots, redirects and HTML: not reverified after code changes; deployment has not happened.

Deploy only after review, forward migration, and release authorization. Post-deploy, check the old and new category paths for a single 308/200 hop, canonical and robots HTML, real products and variant JSON-LD in IRR, no demo records in public APIs or sitemap shards, and all sitemap index entries with gzip/XML parsing. IndexNow and content-lifecycle outbox invalidation are recorded as unfinished work in the existing issue register; this branch does not claim to preserve a running integration. Roll back the app release if projection or redirect checks fail; leave the additive alias table in place and preserve financial/audit records.
