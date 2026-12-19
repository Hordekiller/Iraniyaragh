# CI and release checks

## Adding a feature

- Keep the relevant unit tests under the workspace's existing test paths. Add database invariants for new transactional behavior. Run the forward migration on a disposable database. Preserve the shadow schema drift check and the SQL and seed checks.
- Put browser journeys in `e2e/tests` using the existing web-, admin-, api- or nginx- file prefixes. Check discovery with `pnpm --filter @iranyaragh/e2e exec playwright test --list`. Register a project explicitly in `e2e/playwright.config.ts` for a new surface. Avoid ordering dependencies across files.
- A new file discovered by Playwright joins the four runners automatically. Each gets its own test database, Redis, object store, scanner and staff identity, with one browser worker. Each project/file pair stays together, including serial journeys. Initial weights come from the merged results of [run 50309734788](https://github.com/Hordekiller/Iraniyaragh/actions/runs/50309734788). Missing timings use per-case estimates. Update seconds from clean merged reports when the slowest runner drifts. Never derive the test list from historical results.
- Discovery must retain every reviewed case in `.github/scripts/browser-required.json`. The merged report must contain each discovered Playwright ID once. The 12 existing device exceptions are identified by ID, file, project and title in `.github/scripts/browser-baseline.json`. Review each intentional change with its complementary case. New skips, expected failures, passes after retry, incomplete results, missing archives and failed runners block CI. Investigate retries in `flaky.tsv` and traces in the seven-day browser artifacts.
- New cases run immediately. To protect additions against future removal, generate a candidate snapshot in `e2e` and review its diff. Explain any removals or renames in the PR and include their replacements. Never refresh the list automatically on failure.

```bash
cd e2e
CI=true pnpm exec playwright test --list --reporter=json > inventory.json
node ../.github/scripts/browser-plan.mjs snapshot > browser-candidate.json
diff -u ../.github/scripts/browser-required.json browser-candidate.json
```
- Extend `.github/performance/templates.mjs` for new fixture page types. Check a phone and desktop, cold transfer sizes, requests, overflow, third-party requests before consent and screenshots. Update shared public API contracts and the Android route check when adding native capabilities.
- Run `node --test .github/scripts/*.test.mjs scripts/deploy/*.test.mjs` with Docker running. Workflow edits also require actionlint with ShellCheck. Review the job list in `.github/scripts/release-eligibility.mjs` and metrics labels when adding gates. Keep the required result check on every change.

## Performance and discovery

Lighthouse uses three cold loads of each fixture route and device. Each median must independently meet its limit. A navigation error or missing metric fails the job.

| Device | Minimum score | LCP | CLS | Total blocking time | Transfer |
|---|---:|---:|---:|---:|---:|
| Mobile | 75 | 4,000 ms | 0.1 | 600 ms | 4 MiB |
| Desktop | 85 | 2,500 ms | 0.1 | 350 ms | 4 MiB |

Run from the repository root with Node 22 and Chrome. Use CHROME_PATH for a nonstandard executable.

```bash
pnpm install --frozen-lockfile
npm ci --prefix .github/performance --ignore-scripts
node e2e/scripts/storefront-server.mjs fixture --build-only
E2E_PREBUILT=1 node e2e/scripts/storefront-server.mjs fixture
# In another terminal once /health responds on 127.0.0.1:4173
node .github/performance/audit.mjs
node .github/performance/templates.mjs
```

Production PageSpeed runs daily at 03:13 UTC and manually on main. Configure PAGESPEED_API_KEY in Actions secrets for quota. Never put a key in URLs or logs. The monitor requests performance, accessibility, best practices and SEO on home and catalog. Timeout, quota exhaustion and incomplete measurements fail the monitor independently of PRs. Page and origin field percentiles are separate, with null for absent values. Keep the 30-day reports for #123 and investigate drops alongside Discovery Audit and the TLS monitor. Fixture scores cannot establish production field acceptance.

CI metrics reports job and queue times, total runner minutes before billing rounding and recent success for the same event. Check build cache reuse in the build summary. Compare elapsed time and total runner minutes separately.

## Release and recovery

Packaging, base image, proxy and dependency changes trigger the read-only Image checks workflow on pull requests. It builds all six targets with public test settings and runs the same SBOM and HIGH/CRITICAL scans as publication. All five jobs must pass before merging those changes. Both API targets report independently on vulnerability failures. The migration image runs twice against an isolated PostgreSQL 18 instance, then verifies migration status. A PR cannot supply an archive to publication. The main build repeats the scans with its own inputs and current vulnerability data.

When changing the container runtime, keep Node and Ubuntu digests aligned across the API, admin and storefront. Exercise the Prisma schema engine offline and load the native modules. Keep the Playwright base aligned with the API package and verify the Chromium sandbox helper. The TLS and browser suites read the Nginx base directly from the production Dockerfile.

Only the current main commit can be certified. The read-only gate checks CI, Production Dependency Audit, Android and the managed CodeQL workflow. Recheck the managed workflow ID if GitHub default setup changes. Missing or changed attempts block promotion. A manual publish repeats the policy. No PR cache or upstream PR artifact is a publication input.

Build jobs produce six local images, CycloneDX SBOMs and checksums. HIGH or CRITICAL Trivy findings stop promotion. GHCR writes are separate operations. A candidate or a partial collection of tags is never release evidence. Use the complete digest manifest and Cosign-signed checksums from the successful attempt only. Release artifacts expire after 90 days.

The manual VPS workflow requires a protected production environment, authorized reviewers, VPS_HOST, VPS_USER, VPS_SSH_KEY and independently verified VPS_KNOWN_HOSTS. Provision a clean checkout of the current main commit in /opt/iranyaragh, the existing staging environment, registry pull access and TLS. The workflow does not create those settings. Never run it as a PR smoke test.

1. Choose verify-backup with the recorded running SHA. The host restores a fresh database dump and object copy on an isolated network, checks migrations and reads the restored bytes back. Retain at least two verified pairs. Investigate incomplete backups locally without exporting data.
2. For an authorized deploy, supply the full main SHA and the successful Publish Images run ID. Verify the signed release, workflow attempts and host state. Block on backup, space, TLS, migration or health failure. Check provider acceptance separately.
3. An application rollback needs the retained previously deployed digest file and matching database history. A schema change requires operator reconciliation and a reviewed recovery plan. Never automatically restore over live sales or rewrite migrations.

## Dependency maintenance

Keep the production audit and the full workspace audit blocking at moderate severity. The Lighthouse npm lockfile has a separate audit. For scoped overrides, record the parent package and verify its actual use, especially Nest builds, TypeScript linting and jsdom tests. Review weekly Dependabot changes for npm, Gradle, Docker and Actions. A clean branch audit does not close a default-branch alert until the relevant update reaches main.

## Security and code review

The security job runs on every PR and main push. Gitleaks scans the introduced commits with default rules, without repository ignore files or inline allow comments. ShellCheck checks delivery and recovery scripts. Existing SQL migrations may only be extended by adding a new migration. Dependency Review blocks new moderate or higher findings. Both production and development dependencies must pass the audit.

Zizmor runs offline on all workflows and composite actions with no configuration overrides or ignore comments. Medium and high findings block CI. Two high-severity trigger notices are explicitly reviewed in `.github/scripts/workflow-security.mjs`. Both consumers use `workflow_run` and check out the default branch SHA. Metrics is read-only and never loads upstream artifacts. Publication verifies successful main push evidence independently and consumes only images from its own build. Changing either workflow invalidates its digest. Before renewing it, inspect trigger restrictions, ref, permissions, artifact origins, cache isolation, scripts and attempt checks. Record the review in the PR. Adding a finding, suppressing one or receiving an incomplete scan fails validation.

Vitest enforces application-wide lines, statements, functions and branches. The API also enforces separate thresholds for access, audit, authentication, inventory, orders and payments. The coverage job combines unit and integration LCOV hits without counting a line twice. For each changed file under the three application source trees, cover at least 80% of measured changed lines and 80% of changed branches independently. Both minimums rise to 90% in API access, audit, auth and payments. Test modules, declarations and type-only modules need no runtime coverage. Uninstrumented runtime files fail. LCOV cannot measure comments and lines that generate no executable statements. The check complements the full suite and SonarCloud.

To reproduce after generating all four reports, run `BASE="$(git merge-base origin/main HEAD)" node .github/scripts/changed-coverage.mjs` from the repo root. This compares committed changes. Keep the PR head and the base reference current. Review both a failing example and the repaired behavior before accepting a gate change.
