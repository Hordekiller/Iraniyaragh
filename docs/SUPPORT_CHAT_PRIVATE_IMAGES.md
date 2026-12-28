# Private support images (commissioning only)

Image support is off by default. Existing text messages, OTP, contact intake,
external Bale routing and paired operator replies are unchanged. The upload action
appears only after verified customer contact registration, when the same private
Bale panel and public support launcher are explicitly commissioned. Do not enable SUPPORT_CHAT_IMAGE_ENABLED
before owner approval of image retention/capacity, approved image disclosure, and
successful acceptance with a real private malware scanner and both operator
sessions. The flag defaults off when absent from the API environment. It is
opt-in via the existing private API `env_file` configuration, never a change to
the immutable Bale production/panel overlay. Commissioning is a separately
reviewed configuration operation, not a release-time setting change: the
release continuity gate permits only missing and literal `false` to compare
equally for this flag, while changes to/from `true` or differences in other
integration settings remain blocked. Staging must prove this path before any
production configuration changes. The flag does not enable any other feature.

- Customer image input: canonical base64 JPEG, PNG or WebP up to 640 KiB decoded
  (under the existing 1 MiB transport ceiling), single frame, 8M pixels, at
  most 5000 pixels per dimension. Unsupported, damaged, animated, mismatched,
  unclean or unscannable bytes fail closed. Scan original transmitted bytes,
  then re-encode a maximum 1024x1024 JPEG with metadata stripped (max 256 KiB).
- The private PostgreSQL attachment row belongs to a single support message.
  Atomic message + attachment + generic existing outbox notice + audit; customer
  UUID submission replay is scoped and content-bound. No filename, raw source
  image, signed/public URL, remote fetch, object storage access, or image bytes
  are relayed to the bot. The two operators view images on demand using their
  authenticated same-origin Mini App or permissioned staff view.
- Every retrieval checks the live principal and authoritative message ownership,
  staff allowlist + permission, or current Bale contact generation as appropriate.
  Responses are no-store. Transcript polls receive references only; image bytes
  are fetched explicitly and drawn on a canvas, never placed in URL/markup or
  persisted to browser storage.
- Limits: 3 attempts per customer/minute, 10 globally/minute, one concurrent
  image preprocessing per API process, existing 8 messages/minute limit, 10
  retained images per conversation and 400 total. An advisory lock makes the
  aggregate check safe across API instances. Payload storage is bounded to
  100 MiB, but PostgreSQL WAL, TOAST, snapshots and backups add overhead; assess
  disk before commissioning. No automatic deletion or new worker is introduced.
  Until the owner approves a retention and purge policy, capacity exhaustion
  fails safely and text support continues. Document the actual approved disposal
  schedule and backup lifecycle before enabling uploads; never delete an image
  merely to free disk without that policy.
- Rollback: disable the feature (including the temporary upload UI), then roll
  back API/web/admin to the previous image. The migration is additive; previous
  versions read the static placeholder text without exposing the attachment
  bytes. Preserve the attachment table and account history; no destructive
  schema rollback.

Acceptance on staging: image input mismatch and limits, scanner failure, private
owner/operator authorization, stale generation, replay, exact generic notice,
metadata removal, mobile canvas rendering, both operators' real device access,
MFA staff path, absence of shared cache or external relay, and capacity/disk.
Use synthetic images and no live customer or provider calls.
