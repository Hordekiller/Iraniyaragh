# Paired Bale operator panel: release acceptance

This is an acceptance checklist, **not** deployment evidence. Record the reviewed
commit, timestamp and pass/fail for each gate; never store people, launch data,
cookies, bearer tokens, raw HTTP captures, message texts or order details. A
failed or missing check blocks **its release**, and a local simulation is not an
on-device receipt.

## 1. Keep commissioning and the panel separate

1. Read [worker controls](support-chat-production-runbook.md). The existing bot,
   two distinct verified private operator bindings and **one** worker remain.
   Keep the main web chat functional with the existing contact fallback and
   generic references; no second poller, webhook, guessed quota, extra OTP or
   checkout dependency.
2. Ship the owner commissioning release separately (see
   [its runbook](support-chat-owner-commissioning-runbook.md) after #635).
   With panel and general forwarding off, one verified active site user, current
   verified mobile, fresh UTC bounds <=900 seconds, and all approvals, the owner
   sends two non-sensitive support messages. Both private accounts receive
   each intended alert. Reply from one phone to each **original** in turn;
   check the correct site thread and non-routable coordination notice. Concurrent
   direct replies to one original yield one accepted reply. At expiry, ordinary
   generic behavior resumes; no backdating, previous messages or replay.
   No payment in this smoke. If no active zero-fee self-pickup exists, keep the
   paid commissioning arm off. Do not invent such a shipping method.
3. For the next release, integrate the API verifier, sessions, order projections,
   support routes and reply coordination together; register controllers/providers
   once. Integrate both Next documents, assets and proxy **in the same release**.
   The owner-only window does **not** constrain the panel's queries. Do not arm
   panel access under the assumption it is an owner-only customer filter.

## 2. Verify without customer data or provider traffic

- Run repository quality, type checks, tests, disposable PostgreSQL + Redis
  migrations and integration tests, and Playwright's nginx-routing project.
  Include e2e/tests/nginx-bale-operator.spec.ts: the two TLS documents alone may
  be framed. Old/failed responses, redirects, wrong origin, wrong method, query
  credentials, over-size POST, API, admin, root and adjacent pages stay denied.
  Check exactly one HSTS, private no-store, no cache/tracker/service-worker
  capture, no route or body logging, and the same-origin form handoff. Inspect
  a dedicated throwaway browser only; the intercepted SDK is **not** proof
  that merchant WebView or Bale's current SDK works.
- Test both signed launch identities with private local fixtures. Reject wrong
  sender, bot, different chat context, stale/future, modified, repeated and
  malformed input. No URL, profile, client role or unsigned identity grants
  access. Check logout, per-slot rotation, expiry, lost replay store, config
  removal, both slots, immutable operator key mapping, disabled service and
  rate limits. Redis failure denies access; invalidate sessions and wait out the
  full replay window before reopening after lost replay state.
- List projection contains only fulfillment summary; details recheck paid live
  proof, status, cutover and exact integer IRR (no rounding). Verify variant,
  quantity, SKU, totals, buyer vs recipient, method, eligible tracking and
  invoice data; absent values remain absent. Pickup omits delivery address.
  No credential, authority, payment reference, internal note or unrelated
  contact history. Deny stale, mismatched, refunded, sandbox and excluded orders.
  No API request marks an order paid or triggers a provider payment.
- Two synthetic customer conversations, two independent sessions. Check correct
  transcript, phone visibility only when authorized, attribution, bounded
  pagination, non-blocking typing status and expiry (never send the draft).
  Concurrent sends using one revision: one first response; second sees a
  conflict, retains draft, refreshes and explicitly chooses a follow-up.
  Both distinct replies appear once in the same site thread and on both
  panels. Duplicate identical request returns previous result without a write;
  conflicting reuse cannot overwrite it. Repeat with a direct bot response vs
  panel. Pagination cannot change the active send revision. Operator status
  notices, cross-thread keys and third-party accounts must not route to a customer.

## 3. Promotion and rollback (release owner only)

- Require a clean reviewed diff on current main, no unrelated workflow or
  fixture changes. Verify exact PR head and current main base, all required
  checks (quality, database, E2E, production audit, dependency review, CodeQL,
  Sonar and applicable web checks). After normal approval + merge, independently
  re-check the **new main SHA** including exact image provenance and completed
  publication. Never deploy from a branch tag, previous run, neutral/missing
  required gate or a green image job alone.
- Before a change, verify fresh recovery hashes and isolated restore, free
  resources, prior immutable image set, config/cutover and rollback path. No
  restart within worker cooldown or uncertain provider state. Install through
  the reviewed deploy process, additive database changes only. Standard deploy
  does not manage the optional worker: verify single-worker image, profile,
  mounts and environment separately. Confirm API, storefront, proxy and worker
  match the intended revisions; never print connection strings or configuration.
- Start disabled. Verify service health, live generic support, root, catalog,
  anonymous/auth denial, checkout/OTP route availability without buying or
  sending codes, adjacent headers, and noindex on the exact documents. Confirm
  pair, approved disclosure, provider/retention controls, a new effective
  cutover and owner approval before any operator data access. Panel,
  full-text forwarding and paid receipts are **independent** controls.
- [Official Bale Mini Apps](https://docs.bale.ai/miniapp): on the existing bot
  use BotFather's private conversation **menu button** with the fixed HTTPS URL
  https://iraniyaragh.com/bale/operator and title «پنل اپراتور» (Android <=20
  characters). Do not use a public main app, group URL, tokenized links or a
  second bot. The button is navigation, never authentication. Menu activation
  and account sign-in must be verified separately; deploying HTML cannot
  configure the bot. Preserve the previous menu settings for rollback.
- Owner handset acceptance on both phones: launch from the private button,
  identify the correct slot, check close/background/expiry, available empty
  state, RTL widths, soft keyboard and theme, observe peer typing and messages.
  If verifying live orders is separately approved, reconcile only the owner's
  eligible order; otherwise record unverified. Never copy a customer's data
  to a screenshot. Do not assert delivery, external readiness or sales from CI.
- Stop on inconsistent framing/origin, exposure, wrong identity, duplicate
  delivery, missing replies, unexpected provider status or degradation. Disable
  panel and new forwarding controls, revoke sessions, restore previous menu;
  preserve working generic chat when safe. Roll back to verified prior images
  and matching configuration/overlay through existing procedures. Keep general
  sends **off** on older workers unaware of owner-only ledger scope. Do not
  rewind customer/financial data, drop tables, replay uncertain sends or shorten
  a Retry-After pause. Recheck health, authorization, old support and HSTS.
