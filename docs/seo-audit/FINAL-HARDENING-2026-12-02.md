# Final SEO hardening evidence — 2026-12-02

Base: `origin/main` at `50a068f2ef3a51cf2f817b5e0bc2a1886a11e95c`.
This document records a read-only production snapshot and this branch's proposed engineering changes. The branch has not been deployed.

## Historical category URLs

Production catalog has eight current categories. The nine paths below have no current category or alias record. Live requests returned genuine HTTP 404. The previous Iran-filtered Search Console observations are in [the December 1 audit](PRODUCTION-REMEDIATION-2026-12-01.md); clicks and impressions do not establish an equivalent destination.

| Historical path under `/category/` | Historical scope indicated by URL | Verified current equivalent | Live status | Disposition and final canonical |
| --- | --- | --- | --- | --- |
| `tools` | Tools | None | 404 | Retain 404; no canonical successor verified |
| `sliding-door-mechanisms` | Sliding-door mechanisms | None | 404 | Retain 404 |
| `tools-accessories` | Tool accessories | None | 404 | Retain 404 |
| `wood-effect-cabinet-wrap` | Wood-effect cabinet wrap | None | 404 | Retain 404 |
| `cabinet-handles` | Cabinet handles | None | 404 | Retain 404; a search banner is not a category |
| `concealed-closet-handles` | Concealed closet handles | None | 404 | Retain 404 |
| `doors-locks` | Door locks | None | 404 | Retain 404; cabinet/drawer locks are narrower |
| `door-guide-hardware` | Door-guide hardware | None | 404 | Retain 404 |
| `steel-sliding-door-hardware` | Steel sliding-door hardware | None | 404 | Retain 404 |

For a verified successor, staff with `catalog.write` and MFA can call `POST /api/v1/catalog/admin/categories/:id/historical-aliases` with an idempotency key and `{ "slug": "old-slug", "evidence": "source and scope comparison" }`. The service serializes slug ownership, rejects conflicting/current slugs, writes the alias once, and records the evidence in the audit log. No production alias is inserted by this branch. Both `/category/:slug` and `/categories/:slug` resolve to the final current slug with one 308 when the target is public and indexable.

See [Historical category aliases](../CATEGORY_HISTORICAL_ALIASES.md) for the
operator workflow, one-alias revocation and rollback.

## Demo record and metadata snapshot

The remaining public filter brand is the verified payment-acceptance fixture: brand ID `cmvajtlzy0002l1srlz814gmn`, slug `payment-acceptance`. Its only product (`payment-acceptance-10000-toman`) and variant are archived. The previous seed/import prefix filter did not match this record. The new public policy excludes these exact IDs/slugs and products linked to excluded brands or categories. Staff catalog reads remain separate. No catalog row or financial record is deleted.

Read-only production aggregates (2026-12-02):

| Entity | Rows checked | Missing authored SEO title | Missing authored SEO description | Duplicate nonempty authored title groups | Duplicate nonempty authored description groups |
| --- | ---: | ---: | ---: | ---: | ---: |
| Active products | 39 | 32 | 32 | 0 | 0 |
| Categories | 8 | 0 | 0 | 0 | 0 |
| Brands, including inactive/test | 50 | 32 | 32 | 0 | 0 |

The 32 products with no authored description continue to use a deterministic fallback. This count does not classify the visible fallback as missing. Existing authored metadata has precedence in Web rendering and in SEO Bulk `generate` proposals. No production SEO Bulk apply was performed. A full before/after review of authored copy and content consistency requires editorial approval and per-record review.

Among authored fields, the read-only scan found no description that lacks terminal punctuation, no HTML-like tag in descriptions, and one active-product SEO title above 60 characters. Length alone is an editorial flag, so that title was not overwritten.

Synthetic regression example: before `ریل ساچمه‌ای آسیا؛ برند Asia؛ حرکت روان کشو ریل سه‌تکه آسیا برای حرکت نرم کشو طراحی شده است؛ مشخصات و قیمت در ایرانی یراق.`; after `ریل ساچمه‌ای آسیا؛ ریل سه‌تکه آسیا برای حرکت نرم کشو طراحی شده است؛ مشخصات و قیمت در ایرانی یراق.` The change removes an unverified Latin/Persian duplicate and keeps the complete paragraph sentence. It does not invent a specification.

## Structured data and business policy

Current Product/ProductGroup, variant offer, SKU, IRR and approved review projections remain in place. The owner-approved returns contract in `docs/RETURNS.md` is explicitly not deployed/accepted as a public returns promise; it excludes shipped orders and custom doors and depends on a disabled feature switch. Shipping fees and delivery timing vary by checkout method and no approved public schedule/rate covers all orders. Therefore no `MerchantReturnPolicy` or `OfferShippingDetails` is emitted. Business decisions needed: a published applicable return policy by fulfillment method, activation/acceptance of the returns workflow, and approved region/rate/time shipping rules consistent with checkout. Google's [merchant policy guidance](https://developers.google.com/search/docs/appearance/structured-data/return-policy) requires truthful policy data; [Merchant Center is unavailable to retailers in Iran](https://support.google.com/merchants/answer/11915823?hl=en).

## Discovery and laboratory measurements

The live sitemap index advertised four shards. Each returned 200, `application/gzip`, decompressed correctly, parsed as XML, and together contained 87 unique canonical URLs. The branch's deep audit requested all 87 URLs, checked 200/no redirect and each page's canonical and SEO contract. This is a snapshot of the currently deployed release, not proof of this branch after deployment. No published article was available (`/blog` returned 404).

A read-only server-rendered link graph of those 87 pages found 100 unique same-origin targets and no sitemap URL without an inbound link from another sitemap page. This snapshot does not prove that every target outside the sitemap is valid or that client-side links are crawlable.

Single-run mobile Chrome laboratory measurements (390×844, local network path to production; milliseconds except CLS, transferred resource bytes):

| Page | TTFB | FCP | LCP | CLS | JS bytes | Image bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Home | 453 | 1252 | 1284 | 0 | 308457 | 231873 |
| Shop | 167 | 540 | 1408 | 0 | 306240 | 935749 |
| Product | 262 | 756 | 756 | .003 | 294639 | 174112 |
| Category | 244 | 676 | 988 | 0 | 300387 | 962314 |
| Brand | 254 | 692 | 2136 | 0 | 300387 | 65340 |
| Custom doors | 101 | 644 | 644 | 0 | 317807 | 0 |

These are laboratory observations, not Core Web Vitals field data. INP is unavailable without real-user interaction data. No performance architecture change is justified by this single run. Custom doors had one H1 and visible server-rendered introduction both before and after hydration; the current product terminology is `دکوفیکس` and `فریم‌لس`.

## Requirement disposition

| Requirement | Status | Evidence or blocker |
| --- | --- | --- |
| Both category URL families and one-hop aliases | PARTIAL | Implemented and tested locally; production deployment pending |
| Nine historical Google URLs | PASS | Investigated; all 404 with no verified equivalent, so no guessed redirects |
| Demo/test isolation | PARTIAL | Exact fixture and relation predicates implemented; isolated database and deployed checks pending |
| Shared product metadata fallback | PARTIAL | Shared pure generator and focused tests; full editorial corpus review pending |
| Published metadata audit | PARTIAL | Aggregate snapshot and manual-override protection; per-record editorial review pending |
| Shipping/return schema | BLOCKED | No accepted public policy/rates; unsupported fields omitted |
| Full discovery integrity | PARTIAL | 87 live URLs verified on prior release; new SHA not deployed |
| IndexNow and content lifecycle | BLOCKED | Existing #129 outbox/worker ownership remains open; no eligible notification pipeline exists |
| Internal linking and crawl architecture | PARTIAL | All 87 sitemap URLs had an inbound SSR link; broken target and crawl-depth review pending |
| Custom doors | PARTIAL | SSR/hydration H1 verified; detailed factual content review pending |
| Performance and field CWV | PARTIAL | Mobile lab samples above; field INP/CrUX unavailable |
| Iran localization | PARTIAL | Existing fa-IR/RTL/IRR contracts retained; live Iran network and Search Console refresh pending |
| Full regression and mandatory CI | PARTIAL | Local API 2,272 full-suite unit tests plus the later focused alias-evidence regression, 647 PostgreSQL integration tests, Web 737 and Admin 1,210 unit tests, production builds, lint, typecheck, OpenAPI and dependency audit passed. All GitHub checks including E2E passed on `84118e9`; Sonar maintainability cleanup was then pushed, with 45 focused API and 24 Web tests plus API/Web lint and typecheck passing locally. Checks on the updated HEAD are pending. |

Release status: **NO-GO** until mandatory tests and review pass. Merge and VPS deployment require the requested release authorization. Rollback uses `scripts/deploy/rollback.sh` against the previous exact SHA after a verified backup; no database migration is introduced here.

The first local monorepo-wide test run exhausted the shared host's memory/swap and lost Vitest workers; it also produced a Web hook timeout under load. The same complete API, Web and Admin suites passed when run separately without changing timeouts or assertions. CI remains the authoritative combined gate on a clean runner.
