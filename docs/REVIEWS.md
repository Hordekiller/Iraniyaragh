# Customer product reviews

## Submission and moderation

- The storefront accepts one review per active customer per product. A delivered order belonging to that customer and containing the product is required. The server derives the customer and proof order from the session and the order records. A customer edit moves their review back to moderation and clears the old reply.
- Staff use **نظرات مشتریان** to record feedback supplied by a customer. The product picker searches product name, variant SKU or product ID. This path requires a display name and the customer's review. No account or online order is required. Save a draft or send it for review, then explicitly approve it to publish. Staff can correct entries they recorded, reject, hide, restore, and reply to published feedback. The existing removal policy is to hide the review and preserve its record and audit events.
- Staff may save an internal evidence reference and separately attest that it proves a purchase by the named customer for the product. Changing the display name clears the attestation. A staff entry can be published without an attestation.
- Legacy rows retain their source as unknown. A review with an online order reference shows the verified purchase badge only when the referenced order belongs to its customer, contains its product and is delivered. Eligibility is based on delivery, so valid receivable and store-credit purchases still qualify.
- All writes use idempotency keys, existing session guards, and version checks on changes to an existing review. The customer write limit is 10 per hour per customer via Redis. Staff reads require `reviews.read`. Staff writes require `reviews.moderate` and fresh staff MFA. The review history shows event type, actor and time. The audit log records state transitions and purchase attestation status without copying the private reference or the review body.
- Only approved reviews of active products appear publicly. Public review data contains the customer display name, comment, rating, publication timestamp and optional store reply and verified purchase badge. Internal review origin, proof and staff identity stay in the administrative paths.

## Ratings and public rendering

- Ratings are JSON numbers from 1 through 5 with increments of 0.1. PostgreSQL stores exact `NUMERIC` values. Range and scale checks reject invalid data, including values such as 4.55 that a fixed-scale column would otherwise round on assignment.
- The API computes public summaries from approved reviews on demand. It sums integer tenths and rounds the average once to one decimal, with ties rounded up. The five distribution bars group fractional ratings to the nearest star. Card and search-result requests fetch listing summaries in a batch.
- The server-rendered product page and its JSON-LD share the same first-page review payload. The product or product group includes its aggregate and up to five visible reviews with valid author names. Since each stored rating accompanies a written review, `ratingCount` and `reviewCount` use the same approved count.
- The public review GET routes use `Cache-Control: no-store`. The storefront already fetches product reviews without the Next data cache and memoizes only within a render. No review projection is persisted in Redis or in the search index. Changes are visible on the next read, including publication, hiding, edits, replies and purchase verification.

## API

All paths below are under `/api/v1/reviews`.

- Public reads: `GET /products/:slug` and `GET /summaries?ids=`.
- Customer: `GET /products/:slug/me`, `POST /products/:slug`, `PUT /mine/:id`.
- Staff reads: `GET /admin`, `GET /admin/products?q=`, `GET /admin/:id`, `GET /admin/:id/history`.
- Staff writes: `POST /admin`, `PUT /admin/:id`, `PUT /admin/:id/purchase-verification`, `POST /admin/:id/moderate`, `POST /admin/:id/reply`. Keep the same idempotency key when retrying the same payload.

## Migration and recovery

`20261206090000_review_rating_and_source` adds internal staff review fields and the draft status, relaxes the required customer and order references, and converts existing integer ratings to exact numeric values. The migration is transactional and caps the wait for the table lock at five seconds. The rating type conversion rewrites the review table. Check the table size and active lock holders on the target environment before applying it.

Use the official exact-SHA release workflow and restore-verify a current database backup in isolation before deploying. A lock timeout or any other migration error should abort the release. Reconcile the migration record with the database before retrying. Do not downgrade the rating column or restore an older full database over newer review writes as an application rollback. If the previous API cannot handle the migrated review data, keep the migrated schema and roll forward with a compatible image. Pause review writes during recovery if needed and verify moderation, public summaries and purchase badges before reopening writes.
