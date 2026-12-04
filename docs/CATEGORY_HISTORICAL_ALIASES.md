# Historical category aliases

Use the Catalog API for a historical slug whose scope matches a current public
category. Record the source and overlap as evidence. Search Console traffic
alone cannot prove equivalence. For example, the candidate `screws-wall-plugs`
maps to `screws-and-wall-plugs` only after checking the current public category
and the historical evidence. This change does not register that mapping.

## Operator workflow

Use the ordinary staff password and TOTP flow in [Auth Contract](AUTH_CONTRACT.md)
and send the resulting short-lived staff access token as a bearer credential.
Use the category ID from `GET /api/v1/catalog/admin/categories` and URL-encode
the individual ID and slug segments. All paths below are relative to
`/api/v1/catalog/admin/categories/{id}/historical-aliases`.

| Action | Method and path | Permission | Body |
| --- | --- | --- | --- |
| Inspect one slug | `GET /{slug}` | `catalog.read` | — |
| Register | `POST` on collection | `catalog.write` | `{"slug":"old-slug","evidence":"Archived category and current catalog match."}` |
| Revoke | `POST /{slug}/revoke` | `catalog.write` | `{"reason":"The historical scope was re-verified and differs."}` |

Both commands require an `Idempotency-Key` (8–96 ASCII letters, digits,
underscores or hyphens). Use a new key per intent and retain it for ambiguous
retries. The replay response describes the original command result. Read
status to reconcile current state, especially after a later revocation.
Keep credentials and sensitive data out of evidence, reasons and command logs.

Status includes the current destination slug, registration evidence and
any revocation reason/date. `active` means a manual alias is registered.
Public redirect eligibility is evaluated separately using the live catalog.
`protected` means a preexisting alias or a rename alias. It continues to
resolve as before and cannot be revoked through this command. A revoked alias
remains reserved. A fresh registration or category slug change to that value
conflicts. Repeating revocation with a new key succeeds with `revoked: false`
and preserves the first reason. An alias under another category returns 404.

After registration, check both public route forms without following redirects.
Expect one 308 with the current canonical path and a no-store cache policy.
Fetch the canonical separately and check its 200 and self canonical. An
ineligible destination produces 404 for the alias. After revocation, check
both alias routes for 404 and the destination and known redirects for normal
operation. Alias resolution bypasses persistent API and storefront caches.
Previously observed redirects in search engines can take time to be refreshed.

## Release and recovery

The forward migration adds `CategoryManualAlias` without changing existing
alias rows. Unknown provenance stays protected. Manual registration creates
the routing row, ownership record and audit event in one transaction.
Revocation removes only that manual routing row, retaining ownership, evidence
and audit history. Both the old and new app versions read the same routing table,
so an application rollback preserves the current redirect state.

Keep category slug writes paused during cutover and while running the old image
after rollback. That version does not enforce reservations for revoked slugs.
Retain the additive table on image rollback. Restore the newer image before
resuming category slug writes. For an individual mapping rollback on the new
image, use the revocation command above. Use isolated fixtures for mutation
smoke tests. The production smoke checks can be read-only.
