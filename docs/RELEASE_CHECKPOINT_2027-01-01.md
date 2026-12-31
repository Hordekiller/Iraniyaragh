# Delivery checkpoint — 2027-01-01 (Tehran)

This dated evidence checkpoint supersedes the old execution/status snapshots for
planning purposes, **not** the security, accounting, payment, inventory, or
operator acceptance requirements in AGENTS.md, SECURITY.md and FOUNDATION.md.
It does not mark an entire version complete. The storefront homepage redesign
is called V2; no GitHub version tag or published release existed when checked.
Do not infer a repository-wide 2.0 release from that name.

## Release and live validation

- Deployed SHA: [e475e631](https://github.com/Hordekiller/Iraniyaragh/commit/e475e631592e21815099d2fac6c3fe775c4a4b30).
- Exact main CI [53006527463](https://github.com/Hordekiller/Iraniyaragh/actions/runs/53006527463)
  attempt 2 and signed publication [53012124852](https://github.com/Hordekiller/Iraniyaragh/actions/runs/53012124852)
  succeeded. The approved [deployment 53030812986](https://github.com/Hordekiller/Iraniyaragh/actions/runs/53030812986)
  succeeded after restored backup verification and additive migration
  `20261231160000_category_guides`.
- The running checkout SHA and eleven running services were independently
  verified; public homepage, API readiness and admin landing route responded.
  This is runtime verification, not comprehensive customer/provider acceptance.
- Homepage V2: responsive search placement, nine product carousels and their
  end links, configurable benefits/categories, highlights, banners and guide/blog
  sections. [#778](https://github.com/Hordekiller/Iraniyaragh/pull/778) improves
  home-card appearance and category thumbnails; nine distinct live WebP
  thumbnails transferred 46,320 bytes instead of 1,172,801 (96.05% reduction).
- [#777](https://github.com/Hordekiller/Iraniyaragh/pull/777) makes category article
  links admin-managed. All 21 legacy links across seven categories retained
  their order and labels; seven canonical pages and 21 destinations answered
  HTTP 200. This does not claim Google indexing or live admin editing acceptance.
- An in-memory, synthetic 70-line Persian PDF fixture produced four pages on
  the deployed worker and rejected a missing document correctly. The fixture
  printed assertions before the runner timed out exiting; the worker stayed
  running. No customer document or real financial record was created.
- [Official independent PageSpeed report](https://pagespeed.web.dev/analysis/https-iraniyaragh-com/41nvv3tgc0mqhc4l9xdcdw?form_factor=mobile):
  mobile performance 99, accessibility 96, SEO and best practices 100,
  FCP 1.1 s, LCP 1.6 s, TBT 30 ms, CLS 0. Desktop all four 100.
  These are lab results, not field data or a lasting performance guarantee.
  The mobile old-price contrast regression must be resolved; the visible
  product amounts remain unchanged.

## Work queued; not deployed

| Boundary | Evidence and next step |
| --- | --- |
| Accessibility | [#779](https://github.com/Hordekiller/Iraniyaragh/pull/779) scoped old-price contrast and descriptive carousel links; independent review and exact-head CI required. |
| SSR performance | [#780](https://github.com/Hordekiller/Iraniyaragh/pull/780) bounded deduplication of review summary requests; no price or stock caching. Remaining CSS, JS, long tasks and image savings need attribution and measured validation. |
| Private inventory cost coverage | [#781](https://github.com/Hordekiller/Iraniyaragh/pull/781) evidence-backed read-only staff report. Separate posted/preview amounts, unknown costs never zero. Full typecheck, integration and permission review required. No global valuation activation or opening-stock invention. |
| Corrective invoices | [#421](https://github.com/Hordekiller/Iraniyaragh/issues/421) remains open for independent immutable correction documents; do not edit finalized records. |
| GitHub delivery metadata | Reconcile open issues against actual code, live deployment and acceptance; no arbitrary 100% completion. Roadmap and board must distinguish Acceptance, Blocked and Deferred. |

The owner decided to batch reviewed changes into one subsequent protected
production deployment; the permanent disk-space redesign is not current
scope. Do not bypass required reviewer, signed release, backup, migration or
customer/order preservation gates.

## Issue and project reconciliation

The dated reconciliation of the original 60 open issues and 17 open PRs is
recorded against their existing acceptance criteria; source delivery is not
the same as acceptance. Owner dispositions: #511 and #512 closed as resolved
based on current operational experience (not an independent root-cause
reproduction), #625 closed as low priority, #422 closed while gradual actual
purchase-cost evidence and separate private reporting continue, and #744 closed
without merge. #421 stays open. Counts before this docs PR: 56 open issues,
19 open PRs (including the three draft PRs above); counts are time-sensitive
and not completion percentages. Dependency upgrades, provider acceptance, and
security maintenance retain their exact blockers and checks.

The GitHub Delivery board had stale and incomplete membership. On January 1,
45 missing open issues were added in two confirmed imports; the filtered
open-issue import then returned no items to add, reconciling all 56 open issues
without removing history. The owner explicitly approved the exact board-only
status mapping; all 56 issues now have their corresponding status: 22 Acceptance,
28 Partial, 2 Blocked, 3 Deferred, and 1 Todo (#421). Partial was added as a
separate status to distinguish incomplete work from actively assigned work.
No issue state was changed, and project status synchronization remains off. Review milestone exit criteria individually—no automatic
closure of V1 milestones or blanket claim that the business is fully accepted.
The owner reports real storefront orders and ongoing administration; this
does not independently prove every payment, SMS, return, accounting or
carrier acceptance gate. Older documents remain historical requirements,
not a claim that OTP or sales are universally unimplemented.
