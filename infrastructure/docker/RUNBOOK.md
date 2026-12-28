# Deployment runbook (staging-shaped, single Docker host)

Scope: this is infrastructure only. It adds no product capability and no
business data. It exists so that a deploy is repeatable, reversible and
inspectable on a real host.

## What is here

| Path | Purpose |
| --- | --- |
| `infrastructure/docker/api.Dockerfile` | Compiled API + media worker + migration job |
| `infrastructure/docker/admin.Dockerfile` | Next.js standalone Admin |
| `infrastructure/docker/web.Dockerfile` | TLS Nginx reverse proxy |
| `infrastructure/docker/storefront.Dockerfile` | Internal Next.js standalone storefront renderer |
| `infrastructure/nginx/storefront.conf` | Public vhost: HTTP for ACME + redirect, HTTPS for everything else. The only published ports |
| `infrastructure/nginx/storefront-locations.conf` | The request routing, shared by both server blocks so they cannot drift |
| `infrastructure/docker/compose.staging.yml` | Full stack, internal-only data tier. Pulls images; has no `build:` section |
| `infrastructure/docker/compose.staging.build.yml` | The `build:` sections, for CI. Never passed to a deployment host |
| `.github/workflows/publish-images.yml` | Builds the images for a commit and tags them with that commit's SHA |
| `infrastructure/docker/.env.staging.example` | Every variable, with the negative requirements spelled out |
| `scripts/deploy/deploy.sh` | Pull, back up, migrate, start, wait for readiness, verify over HTTPS |
| `scripts/deploy/ensure-certificate.sh` | Obtain and renew the Let's Encrypt domain certificate |
| `infrastructure/systemd/iranyaragh-certbot-renew.{service,timer}` | Unattended renewal, twice a day |
| `scripts/deploy/backup-postgres.sh` | Dumped automatically before every migration |
| `scripts/deploy/restore-postgres.sh` | Isolated paired-backup verification and explicit clean-database cutover |
| `scripts/deploy/rollback.sh` | Return to a named image tag |
| `scripts/deploy/logs.sh` | Tail every service |

`infrastructure/docker/docker-compose.yml` remains the local development stack.
It is not a deployment target: it publishes Postgres, Redis and the object store
on host ports and ships dev-only credentials.

## Storage inventory

Use the [read-only resource preview and acceptance checklist](../../docs/RESOURCE_ACCEPTANCE.md)
to compare deployed pins, active and stopped container images, and available
filesystem space. Run it only during a stable operating window.

## Manual schema recovery (separate from ordinary rollback)

The normal signed application-image rollback refuses a changed Prisma schema.
Do not bypass those checks or invoke this manual procedure through the normal
GitHub deploy/rollback path. First validate it in an isolated, representative
PostgreSQL 18/Docker staging rehearsal, record the old and new release SHA,
check storage and the effect of restoring historical order/outbox state, and
obtain explicit operational approval. Never provide an untrusted dump.

For a **previously deployed** immutable release with a complete backup pair:

```bash
scripts/deploy/restore-postgres.sh <dump-file> --verify-only <target-release-sha>
```

The verified marker, exact SHA-256 sidecar, paired media manifest (all object
paths, sizes and hashes), target recorded image evidence and every applied
Prisma migration name/checksum are required. The isolated verifier restores
the pair on a private disposable network, with no production credentials or
host ports. It refuses unexpected migration history, capacity or integrity
failures. This does not assert that live deployment or release staging passed.

Only after a representative rehearsal and an explicit maintenance/recovery
approval, use the **separate** destructive cutover command:

```bash
scripts/deploy/restore-postgres.sh <dump-file> --confirm <target-release-sha> --replace-clean-database
```

The operation locks release and backup activity, re-verifies the selected
pair, inventories the exact project containers, stops all application and
one-shot writers (including PDF and any separately configured Bale worker),
refuses unknown services or remaining DB clients, and restores into a new
database created from template0. It verifies candidate migrations and the current schema's referenced product
renditions, door attachments and in-processing source objects against the backup
manifest. Before the database-name swap it performs read-only live object GETs
to compare **all** backup-object checksums, lengths, HTTP/user metadata and bucket
policy (including a final policy reread). Only a complete version 2 manifest
with recorded policy can establish compatibility. No media writes, policy
changes or repairs occur in this schema cutover. The original database remains
retained under the printed recovery name, with connections disabled. There is
no automatic database deletion, client termination, Docker cleanup, service
restart or migration. Additional capacity is required for both databases,
WAL and temporary verification; the script's floor is not a measured peak.

If any step fails after stopping writers, leave them stopped. Inspect the
reported candidate/retained names and media state. A missing, stale or differently
configured live object/policy blocks cutover. Do not repair the live bucket
inside this command or bypass the gate: separately approve and rehearse media
recovery into an isolated destination (or an equivalently controlled media
repair procedure with its own retained backup, integrity and rollback plan),
then re-verify compatibility read-only. Reconcile any later paid orders before
resuming service. Never remove a retained database as routine cleanup.

For a successful cutover, independently verify the exact restored migration
set/database and media, then approve a controlled restart of only the matching
immutable application release. Plain Compose up and newer migrations are
forbidden. The normal panel topology intentionally requires its reviewed Bale
writer to be running; the restore does **not** weaken that check or silently
restart an external integration. Before any explicit Bale restart, review
historical outbox/notifications and confirm the printed exact container/image,
unchanged role bindings and compatibility with the restored schema. Resume
only through a separately rehearsed, approved manual recovery path. Follow with
public/API/checkout/readiness and operator-panel checks. This manual path is
not an approval to deploy or send notifications.

## Images are built in CI, not on the host

A deployment host pulls. It never builds.

`publish-images.yml` builds the images for a commit on merge to `main` and tags
each one with the full 40-character commit SHA, so what a host runs is a
function of the commit alone. The host sets `IMAGE_TAG` to a SHA and runs
`docker compose pull`; `compose.staging.yml` has no `build:` section, so there
is no path by which a host can quietly build something of its own.

Six images are published:

| Image | Compose target | Runs |
| --- | --- | --- |
| `iranyaragh/api` | `api.Dockerfile` `runtime` | the API, the media worker and the media bucket |
| `iranyaragh/api-migrate` | `api.Dockerfile` `migrate` | the one-shot `migrate deploy` |
| `iranyaragh/pdf-render-worker` | `pdf.Dockerfile` | isolated invoice/report PDF renderer |
| `iranyaragh/admin` | `admin.Dockerfile` | the Admin |
| `iranyaragh/storefront` | `storefront.Dockerfile` | the public Next.js renderer |
| `iranyaragh/web` | `web.Dockerfile` | TLS and reverse proxy |

`api` is published once and shared by three services, because those three are
the same Dockerfile target and therefore the same digest.

There are two API images because `prisma migrate deploy` needs the Prisma CLI,
which is a devDependency, and the runtime image is deliberately deployed with
production dependencies only. Publishing the CLI separately keeps it out of the
long-running container; putting it in the runtime image would undo that
hardening. `api-migrate` is large, since it reuses the full build stage, but it
is a one-shot container that exits.

The repository is public, so its packages are readable by anyone and a
deployment host pulls anonymously with no GHCR login. Nothing on the host is a
long-lived registry credential: the publishing token is minted per CI run.

Three consequences worth knowing:

- **The tag is the whole release identity.** `IMAGE_TAG` must be a full commit
  SHA. `compose.staging.yml` refuses to resolve without it, so a host that was
  never given an explicit release fails instead of running `latest`. A rollback
  names a commit, not a moving target.
- **A merge is not deployable until the publish run finishes.** The images
  appear a few minutes after the commit lands. Check the *Publish Images* run
  before deploying, and deploy the SHA it printed.
- **`NEXT_PUBLIC_*` is pinned at build time.** The Admin's API base URL and
  media origin are inlined into its client bundle and must be absolute, so they
  are set in the publish workflow rather than discovered at runtime. They must
  match the host's `.env.staging`. They default to the staging host's origin and
  can be overridden with the `STAGING_ORIGIN`, `STAGING_API_BASE_URL` and
  `STAGING_MEDIA_ORIGIN` repository variables once a real domain exists.

To build the images on a machine that has good registry access, for example to
test a Dockerfile change before it is merged:

```bash
IMAGE_TAG="$(git rev-parse HEAD)" \
  docker compose --env-file infrastructure/docker/.env.staging \
  -f infrastructure/docker/compose.staging.yml \
  -f infrastructure/docker/compose.staging.build.yml build
```

The object store is **RustFS**, pinned to `rustfs/rustfs:1.0.0`, in both compose
files. This replaced MinIO, whose upstream image now requires registry
authentication for anonymous pulls and so cannot be started from a clean
checkout. The swap is confined to the infrastructure layer: the API still talks
plain S3 over the same generic `OBJECT_STORAGE_*` variables through the same
provider-neutral adapter, and path-style addressing is still required. On
staging the console is disabled and no port is published; the dev compose
enables the console so the bucket can be inspected in a browser.

## Release version evidence

After an official deploy or rollback, check image references/digests and the
application runtime version separately. `deploy.sh` writes the private deployment
record only after readiness succeeds. Compose explicitly binds `IMAGE_TAG` and
`APP_VERSION` to the same selected SHA as each application image, overriding a
previous value in `env_file`. This keeps API/worker diagnostic events from
reporting `unknown` or the previous release during an upgrade or rollback.
Never update the rollback record before backup/migration/readiness merely to fix
diagnostic metadata.

From the checked-out release, this probe compares only the public SHA; it never
prints the complete container environment or credentials:

```bash
docker compose --env-file infrastructure/docker/.env.staging \
  -f infrastructure/docker/compose.staging.yml exec -T api node -e '
const expected = process.argv[1];
if (!/^[a-f0-9]{40}$/.test(expected) ||
    process.env.IMAGE_TAG !== expected || process.env.APP_VERSION !== expected) {
  console.error("Runtime release provenance does not match the checkout.");
  process.exit(1);
}
console.log("Runtime release provenance matches the checkout.");
' "$(git rev-parse HEAD)"
```

The offline regression command is
`node --test scripts/deploy/runtime-provenance.test.mjs`. It resolves the real
Compose file with an isolated copy of the public example environment for upgrade
and rollback; it starts no containers and reads no private staging configuration.

## Storefront rendering and discovery

`web` remains the only published service and owns TLS, ACME, `/admin`, `/api`
and signed private/media proxy behavior. Its catch-all forwards whole paths,
including `/_next`, to `storefront:3000`. There is no SPA success fallback: Next
owns status/redirect/cache headers, and upstream failures remain failures. The
edge does not cache HTML or forward customer credentials to object storage.
`/robots.txt`, `/sitemap.xml` and `/sitemaps/*` map directly to API-owned
`/api/v1/discovery/*` projections. Admin chunks stay under `/admin/_next`.

Before the first renderer release, add `PUBLIC_WEB_ORIGIN=https://iraniyaragh.com`
to the private deployment environment. It is the trusted HTTPS apex canonical
source for both API and Next; it must match `STOREFRONT_ORIGIN` and the pinned
Nginx canonical domain. Nginx redirects alternate/unknown hosts to that apex and
never uses a request header to select a canonical domain. A domain change requires
a reviewed proxy configuration change and a matching valid TLS certificate.
`API_INTERNAL_URL=http://api:4000` is an internal origin, not a public canonical.

The renderer receives only explicit public runtime configuration, no database,
SMS, payment or object-storage credentials. `NODE_ENV=production` enables the
Next production runtime; `APP_ENVIRONMENT=staging` retains preview noindex policy.
Only a deliberately configured production environment may be indexed. Deploy
waits for API, renderer, Admin and proxy health independently and probes public
HTML, robots and sitemap over TLS. A healthy renderer does not prove API or sales
acceptance; the existing backup/restore and controlled provider gates still apply.

The renderer is published as an additional exact-SHA image, never built on the
VPS. For rollback, `rollback.sh` reads the target commit's Compose file from the
local Git object database, then pulls that topology and replaces only application
services with `--no-deps`. It never runs migrations or recreates the data tier.
This also supports releases predating the renderer: the old Nginx image serves
its own static files and the renderer becomes an orphan removed without deleting
volumes. Fetch/retain target Git commits and their GHCR images before relying on
that rollback. Schema rollback still requires the verified pre-migration backup.

Offline runtime contracts (synthetic config and upstreams only):

```bash
node --test scripts/deploy/runtime-provenance.test.mjs scripts/deploy/rollback-topology.test.mjs scripts/deploy/restore-safety.test.mjs scripts/deploy/verify-live-media.test.mjs
node --test scripts/deploy/storefront-routing.test.mjs
```

The routing contract launches the real Nginx TLS configuration against bounded
local synthetic upstreams. It verifies status preservation, discovery gzip bytes,
canonical host redirects, Next/Admin assets and quarantine restrictions; it is
not provider or customer-flow acceptance. Full image build and browser gates run
in CI before the official immutable release.

## TLS

Nginx terminates TLS in the `web` container, and ports 80 and 443 are both
published: 443 serves everything, 80 exists so the certificate can be renewed
without the site ever going dark.

The public certificate covers `iraniyaragh.com` and `www.iraniyaragh.com` under
Let's Encrypt's 90-day `classic` profile. It does not cover the bare server IP.
Nginx reads `fullchain.pem` and `privkey.pem` from `/etc/nginx/tls`, bind-mounted
from `TLS_DIR` on the host. After Certbot renews, the script installs that pair
and reloads Nginx. Renewal uses `--webroot` while the proxy is serving: the
challenge token goes into a directory Nginx already serves on port 80.

`ensure-certificate.sh` picks the method from the host's state rather than
requiring a flag: `--standalone` when nothing is listening on 80 (the first
deploy, before the stack exists), `--webroot` once it is up. It then re-registers
the certificate as webroot, so the bootstrap choice does not follow the
certificate into every later renewal.

### Getting a certificate

Install Certbot from its supported distribution for the host and check its
version before first use:

```bash
snap install certbot --classic
certbot --version
```

Test against the staging CA first. The script uses a dry run and does not
replace the installed production certificate:

```bash
cd infrastructure/docker
../../scripts/deploy/ensure-certificate.sh --staging
```

Then the real thing, and confirm it chains to a public root. `--verify_return_error`
is what makes a failed chain a non-zero exit rather than a message to skim past,
and `-CAfile` is the system store, so this is a genuine trust check and not just
a TLS handshake:

```bash
../../scripts/deploy/ensure-certificate.sh
openssl s_client -connect 185.211.59.93:443 -servername iraniyaragh.com \
  -verify_hostname iraniyaragh.com -verify_return_error </dev/null 2>&1 \
  | grep -E 'Verify return code|subject=|issuer='
```

`Verify return code: 0 (ok)` is the line that matters. Also confirm the SAN
contains the domain and `www` names. The same check from the host with
`-connect 127.0.0.1:443` and the domain `-servername` is what `deploy.sh`
relies on.

### Unattended renewal

Renewal is a systemd timer, not a deploy step: a certificate has to keep being
renewed whether or not anyone deploys.

```bash
install -m 0644 /opt/iranyaragh/infrastructure/systemd/iranyaragh-certbot-renew.service /etc/systemd/system/
install -m 0644 /opt/iranyaragh/infrastructure/systemd/iranyaragh-certbot-renew.timer  /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now iranyaragh-certbot-renew.timer
systemctl list-timers iranyaragh-certbot-renew.timer
```

Check the remaining lifetime at any time, and after any incident that touched
the timer:

```bash
openssl x509 -in "${TLS_DIR:-/srv/iranyaragh/tls}/fullchain.pem" -noout -dates
```

`deploy.sh` refuses to run without a certificate and prints this command when
there is none, so a missing certificate is a named prerequisite rather than a
`web` container stuck in a restart loop.

The certificate still depends on the timer and on Let's Encrypt being reachable
when renewal is due. Check both after a DNS or network incident.

The public A and `www` records resolve directly to the Iranian origin, but the
authoritative name servers are currently outside Iran. Availability during a
complete international network isolation therefore also requires a domestic
authoritative DNS arrangement and a test from Iranian access networks; the
domain certificate alone cannot provide that.

## Host layout

Two roots, so that a `git pull` can never disturb runtime state:

| Path | Holds | Why separate |
| --- | --- | --- |
| `/opt/iranyaragh` | the git checkout, pulled and deployed from | replaced on deploy |
| `/srv/iranyaragh/tls` | `fullchain.pem`, `privkey.pem` | must outlive every deploy; a checkout wipe must not delete the certificate |
| `/srv/iranyaragh/acme-webroot` | Certbot's HTTP-01 challenge directory | same, and Certbot writes to it between deploys |

The deployment host needs the repository, because `deploy.sh` refuses to run
outside a checkout and refuses a commit that is not an ancestor of `origin/main`.
That check is the point: a host that could run an unmerged commit would make the
reviewed-deployment guarantee meaningless.

```bash
git clone https://github.com/Hordekiller/Iraniyaragh.git /opt/iranyaragh
```

`ENV_FILE` and `COMPOSE_FILE` in `ensure-certificate.sh` are derived from the
script's own location, so the certificate tooling and `deploy.sh` read the same
env file and compose file without either hardcoding a path.

## First deploy

```bash
cd /opt/iranyaragh/infrastructure/docker
cp .env.staging.example .env.staging
$EDITOR .env.staging          # fill in real values; see the blockers below
chmod +x ../../scripts/deploy/*.sh

# The certificate has to exist before the first `up`: the web container reads it
# at startup and refuses to start without it. See "TLS" above.
../../scripts/deploy/ensure-certificate.sh

../../scripts/deploy/deploy.sh
```

The deploy script refuses to continue if `.env.staging` is missing or there is no
certificate, backs up the database before migrating, fails if the API does not
become healthy, and verifies the public entry point over HTTPS against the real
origin name, so a certificate that is valid for something other than the
configured public origin fails the deploy.

## Provisioning the RBAC baseline and the first administrator

A fresh staging/production database has **no roles at all**. Migrations only grant
new permissions to an already-existing `system-admin`; they never create one. So
two separate operator steps are required after `migrate` and before anyone can sign
in, and `auth:bootstrap` refuses to start until the first of them has run.

These two paths are deliberately narrow and are the only supported way to reach
either environment. The development seed is *not* one of them, and its guard is
untouched.

| Step | Command | Creates | Allowed in |
| --- | --- | --- | --- |
| 1. RBAC baseline | `rbac:baseline -- --apply` | canonical `Role`/`Permission`/`RolePermission` + one audit row | staging, production |
| 2. First admin | `auth:bootstrap -- --confirm` | one staff user with password, TOTP secret and 10 recovery codes | any, in a TTY |

### 1. Apply and verify the canonical RBAC baseline

Run it in a one-shot container that has the release image, so the exact deployed
artifact performs the write:

```bash
cd /opt/iranyaragh/infrastructure/docker
docker compose --env-file .env.staging -f compose.staging.yml run --rm --no-deps \
  api node prisma/apply-rbac-baseline.mjs --apply
```

It requires `ALLOW_RBAC_BASELINE=true` and `NODE_ENV=staging` (or `production`).
Add it to `.env.staging` so the authorization is recorded with the deployment:

```dotenv
ALLOW_RBAC_BASELINE=true
```

In `production` it also requires a second, deliberate acknowledgement:

```bash
RBAC_BASELINE_CONFIRM_PRODUCTION=apply-canonical-rbac-baseline
```

Then verify with the read-only gate, which performs no writes and exits non-zero
on any drift:

```bash
docker compose --env-file .env.staging -f compose.staging.yml run --rm --no-deps \
  api node prisma/apply-rbac-baseline.mjs --check
```

Both commands print only the target database name and counts. Neither ever prints
`DATABASE_URL` or any secret.

Re-running `--apply` is safe at any time. It is additive and idempotent: it creates
what is missing, reactivates a deactivated canonical permission, restores a
revoked canonical grant, and repairs a drifted name or description. It never
deletes a grant an operator added on purpose — a non-canonical grant is reported by
`--check` and left alone, because that is an operator decision rather than drift.

### 2. Provision the first administrator

```bash
cd /opt/iranyaragh/infrastructure/docker
docker compose --env-file .env.staging -f compose.staging.yml run --rm \
  api node scripts/bootstrap-admin.mjs --confirm
```

It runs in a one-shot container from the release image, like step 1, so the exact
deployed artifact creates the administrator. It is `node scripts/bootstrap-admin.mjs`,
**not** `pnpm auth:bootstrap`: the deployment host has no Node or pnpm, because
"the deployment host never builds" — images are pulled, never compiled. Do not type
`--no-deps` here; the container needs the `postgres` service this script reads from.

This one is genuinely interactive. It refuses to run without a TTY by design, it
reads the password without echo, and it will not accept a password outside 15–128
characters. Before it prompts for anything it checks that the `system-admin` role
exists and prints the exact `--apply` command above if it does not, so you are
never asked for a secret only to fail later.

It then generates a TOTP secret, prints it and an `otpauth://` URI **once**, and
waits for a current code from your authenticator app before it commits. Enter the
secret into Google Authenticator (or any TOTP app) *before* typing the code — a
code is only useful once the secret is enrolled, and codes rotate every 30
seconds. The 10 recovery codes are printed once at the end and are not
recoverable.

### Demo data on staging (optional, separate)

Staging may want catalog rows to look like a shop. That is a different, explicitly
staged operation and never part of the RBAC baseline:

```bash
cd /opt/iranyaragh/infrastructure/docker
docker compose --env-file .env.staging -f compose.staging.yml run --rm --no-deps \
  api node prisma/seed-demo-staging.mjs --confirm
```

It requires `ALLOW_DEMO_STAGING_DATA=true` and `NODE_ENV=staging`, and is rejected
in production, development and test, so demo rows cannot reach CI or a real
environment. It creates catalog, pricing, warehouse, location and opening
inventory only. It deliberately creates **no** order, payment, payment confirmation
or SMS delivery success — see the provider note below for why a fabricated success
row is worse than no row at all.

## Ordering guarantees

- **Migrate before traffic.** `migrate` runs `prisma migrate deploy` as a
  one-shot service; `api`, `media-worker` and therefore `admin`/`storefront`/`web` depend on
  it completing successfully. A half-migrated schema never serves traffic.
- **Only Nginx publishes a port.** Postgres, Redis, the object store, the API and
  the Admin have no `ports:`. They are reachable only on the internal network.
- **No default credentials anywhere.** Every secret comes from `.env.staging`.
- **The data tier survives restarts.** Named volumes, plus `restart: unless-stopped`
  on every long-running service, so a host reboot recovers without manual steps.
- **The media bucket is reconciled, not assumed.** `media-bucket` runs before
  the media worker and is idempotent.
- **RBAC before sign-in.** A fresh database has no roles. The operator applies the
  canonical baseline (`rbac:baseline -- --apply`) and `auth:bootstrap` refuses to
  start until `system-admin` exists, so the first administrator is never stranded
  by a half-provisioned database. See "Provisioning the RBAC baseline and the
  first administrator" above.
- **The media worker is checked by state, not by an HTTP probe.** It consumes
  BullMQ queues and never binds a port, so the API image's liveness endpoint
  cannot apply to it. Its healthcheck is disabled and `deploy.sh` asserts the
  container is `running` instead, which still catches a crash loop.

## Negative requirements, enforced in code

These are not conventions to remember. Each one fails a build or a boot:

| Requirement | Where it is enforced |
| --- | --- |
| No fixture storefront in a deployed image | `storefront.Dockerfile` rejects both `VITE_` and `NEXT_PUBLIC_` fixture flags |
| No fixture data in the shipped bundle | `storefront.Dockerfile` scans `.next/static` for fixture markers after the build |
| No fixture staff client in a deployed Admin | `admin.Dockerfile` fails the build on `NEXT_PUBLIC_FIXTURE_AUTH` |
| No development access code | removed from the product in #372; no compose service re-enables it |
| Real payment gateway | API refuses to boot unless `PAYMENT_PROVIDER_MODE` is `live` with a merchant id and https callback, or `disabled`, which no-ops every call |
| Real SMS delivery | API refuses to boot without `SMS_IR_API_KEY` and all four effective template ids (Admin DB or environment fallback), unless `SMS_PROVIDER_MODE=disabled` |
| Real secrets | API refuses staging/production secrets shorter than 32 characters or containing a placeholder |
| https public origins | API rejects `http` for `STOREFRONT_ORIGIN` and `PUBLIC_MEDIA_ORIGIN` |
| Genuine health | `/api/v1/health/ready` checks Postgres and Redis; liveness alone is not used to accept traffic |
| RBAC baseline only on staging/production | `rbac-baseline-policy.mjs` rejects any other `NODE_ENV`, requires `ALLOW_RBAC_BASELINE=true`, adds a second confirmation for production, and refuses a `_test`/`_dev` database |
| No user in the RBAC path | `prisma/rbac-baseline.mjs` writes only `Role`/`Permission`/`RolePermission`/`AuditLog`; asserted by `rbac-baseline.test.mjs` and `bootstrap-artifact-scan.spec.ts` |
| No demo row in the RBAC path | same assertions reject every demo identifier in the baseline path; demo data exists only behind `NODE_ENV=staging` |
| No fabricated payment/SMS success | demo path stops at catalog/inventory and touches no order, payment or notification model |

The deliberate consequence: **staging cannot be made to look successful with
fake providers.** There is no staging payment mode that returns success.

`PAYMENT_PROVIDER_MODE=disabled` and `SMS_PROVIDER_MODE=disabled` exist for
deploying before a provider account does, and they are the opposite of a stub:
the provider makes no network call, so it cannot mint a payment authority, a
settlement reference, a provider message id, or an OTP delivery record. Every
attempt gets an explicit refusal instead:

| Call | Result |
|---|---|
| `POST /api/v1/orders/:orderId/pay` | `503 PAYMENT_PROVIDER_DISABLED`, attempt recorded `FAILED` with reason `gateway_disabled` |
| Zarinpal callback verification | `503 PAYMENT_PROVIDER_DISABLED`, payment left `PENDING`, nothing persisted. If the payment came from a different provider or stored environment, it returns `400 INVALID_REQUEST` instead. |
| `POST /api/v1/auth/customer/otp/request` | `503 SMS_PROVIDER_DISABLED`, challenge invalidated so no undeliverable code stays live |

Both modes are rejected in `production`, where the real credentials are still
required. A payment left `PENDING` by a disabled gateway is deliberately not
marked failed: an authority issued while the gateway was live may already have
been settled, so it is left PENDING without a transition or an outbox event;
only payments that were issued by this gateway and have no stale environment
mismatch reach the `PAYMENT_PROVIDER_DISABLED` path.

A deploy with either provider disabled has **not** passed payment or SMS
acceptance, and the runbook's remaining steps do not substitute for it. Before
enabling real sales, set the mode to `live`/`smsir` with real credentials and
complete steps 5 and 6 of the acceptance list.

## Acceptance before calling a deploy done

Run against the real host, not localhost assumptions:

1. `curl -fsS https://<host>/api/v1/health/ready` returns a ready report.
2. The storefront loads over https and shows a real catalog. With no
   `VITE_SITE_*` values it shows "contact information is not published yet" and
   renders no `tel:` link — that is the correct unconfigured state, not a bug.
3. The canonical RBAC baseline is applied and then verified with the read-only
   gate — `rbac:baseline -- --apply`, then `rbac:baseline -- --check`. A fresh
   database must be able to reach "role `system-admin`, all permissions granted"
   before any sign-in is attempted.
4. A staff operator signs in at `/admin` with a real password and TOTP, through
   the TTY bootstrap (`pnpm --filter @iranyaragh/api auth:bootstrap -- --confirm`).
   The bootstrap refuses to run without a TTY by design.
5. A product draft is created, an image uploaded, and the image becomes `READY`.
6. A real customer order is placed and reaches `PENDING_PAYMENT`. Do **not**
   assert a successful payment without a real Zarinpal callback. With
   `PAYMENT_PROVIDER_MODE=disabled` this step stops at the gateway refusal, which
   is the expected outcome rather than a skipped check.
7. `docker compose ... restart` and a host reboot are survivable: containers
   return on their own and volumes persist.
8. A backup is restored into a scratch database and the row counts are compared.
   An unverified backup is not a backup.
9. The certificate is checked from outside, not just from the host: a browser
   or `curl` to the public origin shows no warning, and
   `curl -sS https://<host>/` does not redirect to itself. Then the renewal timer
   is confirmed armed and a forced renewal succeeds:
   `ensure-certificate.sh --force`.
10. A published product image is fetched through its public URL
    (`https://<host>/media/<bucket>/<key>`), and it comes back with its real
    `Content-Type`. A `200` with `application/octet-stream` means the Nginx
    `/media/` rewrite or the bucket policy is wrong even though bytes are
    flowing, and it is worth checking explicitly.
11. An object backup is restored into a scratch bucket and one image is fetched
    from it. This proves the metadata in the manifest survives the round trip,
    not just the bytes.
12. A rollback to the previous image tag is exercised once before production.

## Container log retention preflight

In an approved stable operating window, run this metadata-only preview from the
repository root with the deployment's actual Compose project name:

```bash
./scripts/deploy/runtime-log-preview.sh "$COMPOSE_PROJECT_NAME"
```

The preview separates the daemon default from settings reported on existing
containers. Null rotation fields mean the setting was not established by the
preview. The tool does not open logs, expose log plugin options, or determine
journald retention, collection, or recoverability.

Durable application audits are written to PostgreSQL. Container and host
diagnostics can still be required to investigate incidents. Before changing a
driver or cap, identify the diagnostic streams, collector ownership and required
retention. Validate bounded rotation and readback in staging using synthetic
events. Record the previous Compose logging settings and verify that recreating
only the affected services with that configuration restores the previous logging
behavior. Preserve existing host and database records during the rehearsal.

## Blockers to clear before this can reach a real host

These are not solvable from the repository and are the reason no deploy has been
attempted yet:

- Server.ir VPS access: host, SSH user, and a domain with a certificate.
- A real Zarinpal merchant id and a callback URL reachable over https.
- Real SMS.ir API key and the four template ids.
- Verified business contact details, if any should be published at all. Until
  then the storefront publishes none, which is the intended behaviour.
- A real catalog, and a decision on who loads it. The demo seed is development
  data and is not a substitute.
- Confirmation of expected traffic, so `PRODUCT_MEDIA_*` limits are chosen
  deliberately rather than left to default.

## What this does not do

- The domain certificate is issued and renewed on this host; see "TLS" above.
- No multi-host, no replicas, no load balancer, no log shipping. This is a
  single-host shape on purpose.
- No automated seed of business data.

### Complete, labelled staging catalog demo

The prior storefront prototypes can be materialized as 15 labelled DEMO products
with two SKUs each, integer IRR prices/history, attributes, nested categories,
real processed images, sanitized descriptions and audited sample stock. Use the
shipped `scripts/import-demo-catalog.mjs`, not the development seed or fixture
login. The environment must be `staging`, both providers disabled, the private
scanner configured, and customer/order/payment/non-demo inventory counts zero.
The command refuses production and existing rows that differ from its manifest.

1. Deploy the reviewed exact-SHA API/media-worker images through the official
   pipeline. Verify the database backup by restoring it into an isolated scratch
   database before any import writes; retain object-storage backup as well.
2. Obtain the existing maintenance operator's opaque user ID without exporting
   account/credential data. The account must be active and currently hold
   `catalog.write`, `catalog.media.write`, and `inventory.adjust`. The command
   uses authenticated SSH maintenance access; it creates no session or identity
   and is not evidence of an interactive Admin MFA acceptance.
3. From the repository deployment directory, run the shipped command:

   ```sh
   docker compose --env-file .env.staging -f infrastructure/docker/compose.staging.yml exec -T \
     -e ALLOW_DEMO_STAGING_DATA=true api \
     node scripts/import-demo-catalog.mjs --confirm --operator-id "$DEMO_OPERATOR_ID"
   ```

4. Re-run the same command to verify idempotence. Existing stock movements and
   price history are never rewritten or reset. Import failure leaves real draft
   or processing state and stops publication; repair the reported dependency.
5. Run `--verify` in place of `--confirm`, check storefront/API/image paths, safely
   restart services, then verify again. The importer uses actual signed uploads,
   worker processing and lifecycle publication; it never sets media READY or
   product ACTIVE directly.

The manifest and image provenance are documented in
`apps/api/scripts/demo-catalog/README.md`. Every sample remains explicitly DEMO
and must stay isolated from production sales. No reviews, customers, orders,
payments, OTP delivery, video support or provider successes are fabricated.


### SMS.ir real staging acceptance (#114)

Follow [SMS_IR_STAGING_ACCEPTANCE.md](../../docs/SMS_IR_STAGING_ACCEPTANCE.md)
for private credential/template approval, bounded non-sending account checks,
durable controlled operator tests and real handset evidence. Environment-managed
activation/timeout/secrets remain read-only in Admin; approved template IDs are
editable in the separate **قالب‌های SMS.ir** section and persisted in PostgreSQL. `SMS_IR_TEST_SEND_ENABLED` defaults to
false; an approved private `SMS_IR_TEST_MOBILE` is required for a confirmed test.
Deploy environment changes through the official exact-SHA release path. Keep
payment mode unchanged. Missing approvals or handset evidence keep #114 open.

## Search indexing switch (`APP_ENVIRONMENT`)

`APP_ENVIRONMENT` is unset in `.env.staging` by default and then resolves to
`staging`: all pages answer `noindex, nofollow`, `robots.txt` is `Disallow: /` and
Search Console reports the sitemap as «Couldn't fetch». To allow indexing of a live
store, set `APP_ENVIRONMENT=production` (this also sets the API/worker `NODE_ENV`).

Preconditions: `PAYMENT_PROVIDER_MODE=live` and `SMS_PROVIDER_MODE=smsir` (production
rejects `disabled`), `PUBLIC_WEB_ORIGIN` is the HTTPS apex, and the business has
accepted that the store becomes discoverable.

```sh
cd /opt/iranyaragh/infrastructure/docker
index_snapshot=".env.staging.before-indexing-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p .env.staging "$index_snapshot"
chmod 600 "$index_snapshot"
python3 - <<'ENV_PY'
from pathlib import Path
p = Path('.env.staging')
lines = [line for line in p.read_text().splitlines() if not line.startswith('APP_ENVIRONMENT=')]
lines.append('APP_ENVIRONMENT=production')
p.write_text('\n'.join(lines) + '\n')
ENV_PY
docker compose --env-file .env.staging -f compose.staging.yml config --quiet
docker compose --env-file .env.staging -f compose.staging.yml up -d --no-build
```

Verify, then submit the sitemap in Search Console:

```sh
curl -s https://<domain>/robots.txt                      # Allow: / and Sitemap: line
curl -sI https://<domain>/ | grep -i x-robots-tag        # no noindex header
curl -s https://<domain>/ | grep -o '<meta name="robots"[^>]*>'   # index, follow
node .github/scripts/discovery-audit.mjs https://<domain>          # full contract audit
```

Rollback: select the private snapshot for this exact change, check for intervening
configuration changes, restore the compatible settings and re-run the same `up -d`.
Do not overwrite a newer credential/provider change blindly.

## Governed blog and production SEO release checks

1. Select the exact merged main SHA whose Publish Images workflow succeeded. PR
   quality/typechecks can pass while a minimal Docker build context is missing a
   cross-repository test import; the storefront build explicitly includes the SEO checker.
2. Take fresh database/media backups and verify restoration into isolated scratch
   targets before relying on them. Preserve production data and remove only scratch targets.
3. Apply forward migration `20261106120000_blog_articles` when pending. Run the guarded
   canonical RBAC baseline `--apply`/`--check` with `ALLOW_RBAC_BASELINE=true`; production
   also requires `RBAC_BASELINE_CONFIRM_PRODUCTION=apply-canonical-rbac-baseline`.
4. Wait for the new API's readiness before updating Admin/storefront/edge. Verify the
   six application image tags/digests, workers, real TLS and current configured SHA.
5. Check public blog list/RSS and expected empty-blog 404; protected blog Admin reads
   must deny anonymous access. Real editorial writes require a real operator.
6. Run the full deployed discovery audit: product seller Organization identity must
   include the configured canonical store URL. Five static public pages or fixture
   rendering alone do not cover eligible production Product schema.
7. Configure GitHub `PRODUCTION_WEB_ORIGIN` and dispatch the existing Discovery Audit
   only after that acceptance succeeds. Missing configuration leaves its production
   stage inactive; it is not a successful site audit.

For a repeat indexing switch, update the existing APP_ENVIRONMENT entry exactly once
rather than append conflicting duplicates. Back up the private environment, validate
Compose/runtime config, preserve payment/SMS settings, and retain noindex on private
pages. The website being crawlable does not mean Google has already indexed it.

A public test article and newsletter subscription/delivery are planning scope in
`docs/NEWSLETTER_PLAN_FA.md`; this deployment procedure does not publish content or
send marketing messages automatically.

### Dedicated newsletter marketing credential

Do not put `NEWSLETTER_SMS_API_KEY` in shared `.env.staging` (a blank legacy
entry is harmless). Keep the dedicated commercial credential in
`infrastructure/docker/.env.newsletter`, owned by the deployment user with
mode 0600 (0400 read-only is also accepted), containing solely the
`NEWSLETTER_SMS_API_KEY=<approved private value>` entry. This file is ignored
by Git and excluded from Docker build context. Verify the deployment host reports Docker Compose 2.30+
for optional raw env-file support; an older/unknown version blocks the preflight even if the key is absent. Only API and media-worker read it;
other application services explicitly blank the key. The file is optional,
so an uncommissioned deployment remains default-off and does not require a
secret. The deploy guard refuses a nonempty shared key, symlink, broad
permissions or extra private variables without echoing credential values.
Do not print or archive expanded Compose output; use `config --quiet`.
Preserve the private file independently of database backups and release source,
and keep marketing activation flags/cutoffs in the vetted shared configuration
as described in `docs/NEWSLETTER_CRM_DELIVERY.md`. Rehearsal never reads it.
