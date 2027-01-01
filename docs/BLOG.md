# Blog / governed articles

> Documentation review: **2026-11-07**. [Current implementation and release boundaries](CURRENT_STATE.md) is the starting point. Source, CI, published images, deployed SHA and operator/provider acceptance are separate evidence levels. Dated sections below preserve their original checkpoint and do not assert current VPS parity.

The blog stays hidden until an operator publishes the first article. With no live
articles, `/blog` returns 404 and the homepage, navigation and sitemap omit blog links.

## Workflow and permissions

`DRAFT → IN_REVIEW → PUBLISHED → ARCHIVED` (published → draft = unpublish).

| Permission     | Allows                                                                 |
| -------------- | ---------------------------------------------------------------------- |
| `blog.read`    | list and open articles and revisions                                   |
| `blog.write`   | create/edit drafts and in-review articles, submit for review           |
| `blog.publish` | publish (also scheduled), unpublish, archive, return to draft, edit live/archived content |

Writes require a valid STAFF_MFA session and an `Idempotency-Key`. Unpublishing and
archiving also require staff MFA within the last five minutes. Updates
carry `expectedVersion` (stale writes get `STALE_VERSION`). Every write is audited and
saves an immutable `BlogPostRevision`.

**Review deviation, disclosed:** the SEO plan asks for an independent reviewer.
Publishing records the publisher as `reviewerId`; if the publisher is also the author,
the article is flagged `selfReviewed` in the API, the admin UI and the audit event.
It is allowed so a one-person shop can publish, but it is visible, never silent.

## Content rules

- `bodyHtml` is sanitized on the server (shared ADR-0016 sanitizer, `h1` demoted to
  `h2`). Images (up to 20, plus the cover) are references to READY product images:
  the server rewrites each one with its real URL, width/height and `loading="lazy"`,
  uses the editor's alt text (falling back to the media's alt) and rejects an image
  with no alt or an unavailable image. The cover needs its own alt text.
- Publishing is blocked for thin content: ≥ 300 characters of text and an excerpt of
  ≥ 50 characters.
- Up to 8 tags (labels only, no tag pages) and 10 sources (https, title, access date).
- Renaming a published article keeps the old URL as a one-hop `308` redirect
  (`BlogPostSlug`); a slug can never be reused by another article.
- A future `publishedAt` schedules publication; the article is invisible to the
  public API and sitemap until it is due.

## Image uploads and retention

Blog writers can upload and preview a cover or insert images individually at the
current text cursor. The same picker offers the existing READY product and blog
library. An upload updates the library without saving any article fields.

All routes below are under `/api/v1/blog/admin/media`. They require current
`blog.write` and a valid STAFF_MFA session. Mutations also require an ASCII
`Idempotency-Key` of 8–96 characters. Archiving an image additionally requires
staff MFA within the last five minutes.

| Method and path | Request and response |
| --- | --- |
| `POST /uploads` | `originalFilename`, `declaredMime` (JPEG, PNG or WebP), `bytes` (up to the configured image limit, maximum 20 MiB), and Persian `altText` (up to 200 characters). Returns `data.upload` with `mediaId`, signed PUT URL, required headers, expiry and version. |
| `POST /:id/confirm` | Send `{}` or `checksumSha256` after the PUT. Storage metadata is checked and the shared worker is queued. The worker checks actual bytes and image type, scans the source and generates renditions. |
| `GET /:id` | Returns `data` with `state`, `version`, `failureCode` and `image`. The owner can preview and select the image after it reaches READY. |
| `POST /:id/archive` | Pass `expectedVersion`. The owner can archive a terminal image after its last reference is removed. In-use images return `MEDIA_IN_USE`. |

The same attempt key can be reused if the PUT or confirm is uncertain. Retrying
confirmation requeues eligible work. Processing status is polled separately.
A different staff member can choose a READY library image but only its owner can
confirm, poll or archive that upload. Catalog media permissions stay independent.

The dedicated `BLOG` scope shares the existing quarantine, queue, scanning and
rendition pipeline. It cannot be selected by the storefront asset endpoints.
A forward migration records body references from the previous writer’s canonical
HTML. Saves update these rows in the same transaction as the article and its
revision. Blog writes, product and blog image archives, and blog orphan cleanup use
Serializable transactions. PostgreSQL rejects a concurrent attach/archive
combination that would leave a reference to an archived image. Draft, scheduled, published and
archived articles retain their current images, including when an archived article
returns to publication. Historical revision snapshots keep their HTML, while
only the current article protects its media. Unreferenced READY/FAILED blog assets
become eligible for archival after 90 days from upload, and the existing worker
removes archived renditions after 30 days.

## Home discovery

The root layout and homepage share the first public blog-list request during
server rendering. The homepage displays up to three due published articles in
publication order, using the CARD WebP rendition when present. The fetch uses
a 1.5-second deadline. React shares one lookup per server render. Next does
not reuse this listing across requests. Public list and article responses
require revalidation before reuse, including after a withdrawal. An empty or unavailable list hides the
section and the navigation link without blocking the storefront.

## SEO surface

`/blog` (paginated, canonical per page), `/blog/<slug>`, `/blog/feed.xml` (RSS 2.0).
Article pages emit `BlogPosting` (store as author — staff names are never published —
real `datePublished`/`dateModified`, `citation` from sources), `BreadcrumbList`,
`og:type=article` with published/modified times, and an RSS `<link rel="alternate">`.
The sitemap gains bounded `blog-<range>.xml.gz` shards (target 1,000 live articles
per shard, with `lastmod` = last significant content change and the cover as
`image:image`) and `/blog` only when something is live. Ranges are built in one
repeatable database snapshot, and every shard rechecks publication eligibility.
The previous `blog-posts.xml.gz` URL remains readable for catalogs below its
10,000-article limit; newly generated indexes always use the ranged shards.
Product sitemap URLs carry their first ready image as `image:image`. Share previews
(`og:image`/`twitter:image`) use the widest rendition with real width, height and alt.

## Deploying

1. Forward migration `20261106120000_blog_articles` (new tables only).
2. Run `pnpm --filter @iranyaragh/api rbac:baseline` so `blog.read/write/publish`
   exist and are granted to the system administrator role; grant them to other roles
   deliberately.
3. Production stays noindex while `APP_ENVIRONMENT`/`NODE_ENV` are `staging`.

## Source, runtime and planned publication boundary

The blog capability was delivered by #517; the source adds canonical product seller
identity in #518 and the build-context dependency in #519. Current release evidence,
not the presence of these source files, establishes the actual runtime version.
An empty public blog remains intentionally hidden. A public test article and a
per-article test indexing policy are [planning scope](NEWSLETTER_PLAN_FA.md).

Use the guarded baseline path explicitly: `ALLOW_RBAC_BASELINE=true` plus production
confirmation `RBAC_BASELINE_CONFIRM_PRODUCTION=apply-canonical-rbac-baseline`, then
`node prisma/apply-rbac-baseline.mjs --apply` and `--check` in the selected release's
API environment. Never use a development seed or test identity for this rollout.

Verify public list/RSS, correct empty-blog 404/navigation behavior and anonymous Admin
API denial after deployment. Verify editing/review/publication/scheduling/rename/archive
with a real operator before asserting full live editorial acceptance. Self-reviewed
publication is explicitly flagged; it is not independent review.

Newsletter delivery and welcome-coupon issuance are not implemented by the blog's RSS
or article publisher. Keep them in the separate newsletter plan.

## Conditional blog discovery links

Header, navigation drawer, homepage content section and footer use the same
server-resolved `hasLiveBlog` state through `BlogNavProvider`. They add no independent
blog polling or per-surface API request. The public API counts only due published
articles; draft, in-review, future-scheduled and archived content does not enable links.
The layout caches only the presence boolean for up to five seconds per process.
Concurrent misses share one lookup. An unavailable API hides links for 500 ms.
Homepage content always reads the current list and updates the flag immediately.
A browser that retains the previous shared layout may need a full page reload after
publication or archive to receive the updated server-resolved state.
An API failure hides these links. Homepage content is included in initial server HTML
with an h2 and a normal blog link; no article count, summary or article body is invented.


### Deploying the media extension and rolling back

Verify fresh database and media backups and record the current release SHA before
entering the maintenance window. Keep the web, PostgreSQL and object-store
services running. In the production Compose project, using the same environment
and Compose files as the deploy script, stop the old API and media worker with
`docker compose … stop --timeout 30 api media-worker`. Verify both are stopped.
Run the official `scripts/deploy/deploy.sh` with the reviewed merged SHA checked out.
It takes its pre-migration backup, applies `20261204120000_blog_media` and starts
the new services. Keep the old API and media worker stopped until the new
release is ready so no old writer can change article references after backfill.
Expect a brief API interruption during this window.

The migration adds a relationship table, indexes and the new permitted media
scope. The existing `blog.write` permission is sufficient for the extension.

For a UI rollback, use the previous web and Admin builds with the new API and
worker. If the API must also roll back, temporarily freeze article writes and
product/blog media archives and pause media cleanup until the forward-compatible
API and worker are restored. The previous writer cannot maintain the relationship
table for new saves. Keep the applied migration, media rows and object keys.
Before re-enabling writes, verify the stored references and READY renditions
against current article HTML. Do not reverse the scope constraint or remove the
relationship table while blog assets are in use.

## Article discovery outbox (#129)

The forward migration records future changes only. A transaction trigger coalesces
edits by article slug, queues both sides of a live rename, defers scheduled posts
and removes pending schedules cancelled before publication. No article body,
operator identity or provider credential enters this table.

The isolated drain accepts a transport supplied by the caller. No production
transport, credentials, scheduler or historical backfill are enabled. It leases up
to 50 intents for two minutes with skip-locked selection. A newer commit clears
the old claim. Only explicit retry-safe failures back off for 1, 2, 4 and 8
minutes. The fifth failure or a permanent refusal enters DEAD. Lost responses
and expired claims enter UNKNOWN for reconciliation. ACCEPTED refers only to
transport acceptance. No outcome establishes search indexing.

Before enabling delivery, verify the origin, provider authorization and response
mapping, operator access to dead letters and the cost of uncached first-page
reads on the shared layout. Other entity types are outside this slice.
