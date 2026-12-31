# SEO manager: release and operational notes

The admin `/seo` workspace manages manual metadata for products, categories,
brands and fixed public pages. Blog metadata stays in the existing blog editor.
Metadata falls back to verified catalog data when an override is empty. The
dashboard performs paginated, on-demand database checks; it is not a crawler.
Bulk changes require a preview digest, an idempotency key and the existing
catalog authorization. Each request is limited to 25 entities. No new service,
container, worker or recurring task is introduced.

## Release

1. Build and test outside the production VPS. Confirm a fresh, restorable
   production backup and measure current free RAM, disk and CPU before release.
2. Deploy the API with migration `20261130120000_catalog_seo_metadata`, then
   deploy the admin and storefront using the existing release workflow. The
   migration adds nullable SEO columns and `SeoPage`; existing rows remain
   valid and automatic metadata continues to work.
3. Smoke-test public metadata and JSON-LD for one product, category, brand and
   fixed page; verify the admin editor, one dry-run bulk preview and the
   database audit. Run the existing SEO page and discovery workflows against
   the deployed release. Check Search Console only after Google recrawls.
4. Record before/after container RSS, CPU, disk, database query counts and
   response latency under comparable traffic. The 30 MiB steady-state RAM
   target cannot be certified by local builds or historical VPS observations.

## Rollback

Roll back application images through the existing release workflow. Do not
drop the new columns or table: they are nullable and backward compatible with
the previous application code. Preserve any editorial data entered after the
release. Investigate a failed migration before attempting another deploy.

## Editorial and Search Console boundaries

The system does not invent product descriptions, GTINs, shipping costs,
delivery estimates, return windows or review data. The current merchant
listing report has non-critical warnings for those missing source facts; a
valid schema cannot truthfully fill them without approved business/catalog
data. The database dashboard does not claim to detect broken links or orphans;
the existing external discovery workflow owns crawl checks. Canonical and
indexability policy remains route-owned so editors cannot index private or
filtered pages. Google indexing and rich-result eligibility remain Google's
decision after recrawl.

## Related articles on category pages

In the admin category list, use **مقاله‌ها** next to a category. Search by
article title or slug, add a result, move it up or down, and save the list.
An empty link label follows the current article title. Removing a link leaves
the article and every other category intact. New categories can select articles
during creation. Each parent and child owns an independent list of up to 24
articles. The normal category editor still owns the introduction, body and FAQ.

The picker requires staff MFA and `catalog.read`. Saving uses `catalog.write`.
The separate editor sends only `guides` in the category PATCH. Omission preserves
the list and an empty array clears it. Unpublished articles stay linked but
hidden until live again. A hard deletion removes the relationship. The public
SEO response uses the current article slug and a representation-based ETag.
Only indexable, unfiltered first pages with products render the guide section.

### Release verification

After approval, use the official release workflow and a restore-verified backup.
Rehearse migration `20261231160000_category_guides` on a restored database
before rolling out the API and then the web and admin images. Match the 21
historical anchors on seven categories against the migration manifest,
including historical slug owners. Investigate any unmatched rows before
switching application traffic. Missing records are skipped and no article or
category is created. Replaying the migration preserves subsequent editor changes.

Check the rendered HTML without JavaScript, follow live destinations, compare
canonical URLs, metadata, structured data and sitemap entries, and confirm that
filtered and paginated routes still omit the section. On application rollback
retain the additive table and editorial data. Older storefront images display
their original fixed links until the new version is restored.
