# Canonical PR, Review and Merge Workflow

Applies to contributors and agents.
See [CI, browser coverage and release operations](CI_V3.md).
Current source/runtime and release gates are documented in [V1 reconciliation](V1_RECONCILIATION.md).

## Required merge checks

GitHub branch protection on `main` may be disabled by the repository owner.
Before merging, read back the active settings and record the result. When
GitHub does not enforce the checks, the person merging the PR must verify
and record each requirement below for the current PR head. Leave repository
settings as configured by the owner.

- Confirm the PR head is up to date with `main` and that all required checks
  succeeded on that exact SHA. Verify `required`, `quality`, `unit`, `build`, `database`, `e2e`, `sonar`,
  `performance`, `security`, Android jobs for affected changes,
  `dependency-review`, `production-audit`, `Analyze (actions)` and
  `Analyze (javascript-typescript)` from GitHub Actions app 15368, and
  `CodeQL` from GitHub Advanced Security app 57789. Missing, skipped,
  neutral, pending and failing checks must be resolved before merging.
- Record an engineering review of the complete final diff and resolve
  blocking comments and merge conflicts. Use independent review when
  available and identify self-review accurately.
- Merge using GitHub's normal squash action. Keep linear history and respect
  any active repository rules. Force pushes to `main` and deleting `main`
  are outside this release workflow. Keep the required checks and security
  test thresholds intact.

## Delivery and review sequence

```text
IMPLEMENT → LOCAL VERIFICATION → PUSH → EXACT-HEAD CI → ENGINEERING REVIEW
  → (findings? FIX / PUSH / NEW CI / REVIEW) → FREEZE → NORMAL SQUASH MERGE
```

Record owner, implementer, integration owner and reviewer/review method honestly.
Auth, RBAC, migrations, money, inventory and payment changes require explicit
review of authorization, privacy, invariants, concurrency, idempotency and recovery.
A new push/rebase requires fresh CI and updated review evidence. Do not use empty
commits to repair attribution or treat older green runs as evidence for a new tree.

Dependent PRs declare `Depends on #N`. Merge the dependency first, retarget/rebase
once against the new main, resolve semantic conflicts and revalidate. After every
2–3 merges in the current train run combined latest-main validation before continuing.
Do not accumulate unrelated new PRs ahead of existing release blockers. The owner's
current cadence is one completed slice, start fresh tests/CI, then pause for review.

## Release boundary

Image publication waits for the **current main SHA** to have successful push
runs for CI (including SonarCloud and all browser shards), Android and
Production Dependency Audit, plus successful managed CodeQL analysis. The CI completion event is only a trigger:
the separate read-only authorization job checks the latest originating
attempt and required job results with the GitHub API. Manual dispatch is
main-only and applies the same checks; if an independent check finished
after the bounded wait, dispatch again after it succeeds. Reruns of the
publish job revalidate before GHCR login. Missing, skipped, cancelled, stale,
wrong-SHA, or failed evidence never grants publication.

Dependency Review and GitHub-managed CodeQL remain part of PR review.
Use the signed digest set and the manual production workflow for new
releases. Existing tags have no retroactive certification.

Merge is not deployment proof. Use official Publish Images for the exact merge
SHA, resolve all six published image tags to digests (the media worker shares the
API image), restore-verify a fresh backup before
relying on it, and use the authorized official deployment path. A migration failure
must abort. No latest tag, VPS build, source copy or running-container patch.
Record runtime image/digest/migration/health evidence and actual Admin/customer/
provider acceptance separately. Do not reset or seed live sales data.

## Sonar and security evidence

Trusted internal scans receive the token only for the token check and scan.
Forks require a trusted review run before the quality gate can pass.
Never lower coverage or alter application behavior to hide infrastructure failure.
#213 remains open until an organization administrator confirms the historic
suspension banner/account state. Green scans alone do not prove that state.
Production audit passing does not imply that all default-branch advisory alerts
are resolved. Scoped fixes #441/#442 are merged and deployed; remaining advisory
triage stays tracked under #77 without suppressing security controls.

## Final merge checklist

- Latest main, final head, base and dependency state recorded.
- Full diff reviewed; migration/contract/OpenAPI drift checked where applicable.
- Required exact-head checks all successful; no unresolved review blocker.
- No secret, customer data, fixture or fabricated provider evidence in artifacts.
- Record active protection settings and exact-head verification. Squash merge once every required check and review condition is met.
- After merge: combined CI and official exact-SHA publication/deployment as authorized.

## Historical policy

The owner authorized solo delivery on 2026-09-25. Protection subsequently required
one independent account approval and last-push separation at the Oct 15 checkpoint.
The Oct 17 owner decision removed those two approval requirements. On
2026-12-06 the owner directed contributors to keep the current GitHub branch
settings and enforce the merge checklist above even when protection is disabled.
Older review requirements in dated plans remain historical. Historical documentation
synchronization #12 was delivered through #443; current
source/deployment/issue evidence is recorded in V1_RECONCILIATION.md.
