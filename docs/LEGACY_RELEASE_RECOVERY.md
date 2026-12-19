# First signed deployment from a running legacy release

This is a manual, one-host application recovery option for the transition from
`f3a597785732b7f61d5759ac6807b5ef30d5642c`. It does not authenticate a historical
release. The trust anchor is the **currently healthy running installation** and
its original SHA-tagged local images. Never synthesize a manifest or a deployed
marker. Never use the generic orphan-removing rollback on this topology.

## Before approving the release

1. After review and merge, use the exact new main commit and its successful CI
   and Publish Images runs. A merge changes the release SHA. Do not reuse a
   publication from an earlier main. Verify the normal production workflow,
   environment approval, signing and evidence requirements are available.
2. Rehearse on an isolated host. Run `bash scripts/deploy/rehearse-recovery.sh`
   from repository root with locally cached alpine:latest and nginx:1.27-alpine.
   This exercises Docker replacement and failure handling using disposable
   stand-ins. Separately test the actual published images, migration entrypoint,
   readiness, TLS and recovery with synthetic data and an isolated network.
   Never connect a rehearsal to live volumes, secrets, providers or polling.
3. On the authorized host, freeze other operators, pruning and scheduled
   maintenance. Confirm no pending migrations or schema divergence, a verified
   restorable database and media backup, adequate space for the **peak** of
   backup, restore test, both image sets and runtime headroom. The deploy
   script's 10 GiB minimum alone does not prove sufficient space. Check Docker
   and backup filesystems separately. Keep the old images and pins.
4. In a clean, fast-forwarded /opt/iranyaragh checkout at current main, use the
   same Docker daemon, Compose version, project, paths and environment as the
   running installation. Review the actual Compose labels, service hashes,
   mounts, network, published ports, TLS and PDF seccomp paths against the
   previous configuration privately. The only supported API overlay is the
   pinned compose.bale-panel.yml after the base and before any digest pins.
   The worker stays on its separate base plus compose.bale-production.yml.
   For project iranyaragh, panel-inputs.sh validates the separate read-only
   bind metadata and ordered non-secret settings against reviewed fingerprints.
   It checks the worker hash in a subshell and exposes only API inputs to
   application Compose. Never regenerate a fingerprint from an unreviewed
   deployment or copy a bind file to force a match.
   Confirm the existing host inputs reproduce the live API hash and the
   read-only verifier mount without copying secrets. Stop on missing inputs,
   any other overlay, role changes or configuration drift. The signed forward
   deployment must include the corresponding panel-aware deployment guard
   before this procedure is usable. Confirm no active profiles,
   automatic orphan removal or injected Compose options. Verify sidecar
   configuration is unchanged before the normal workflow reconciles services.
   Record the real Bale container ID, image ID, start time, restart count and
   provider-independent worker health. Check the public routes below.

## Capture and release

Run these commands only in the authorized maintenance window. Use the approved
candidate SHA for NEW, independently confirmed against GitHub. The Compose binary must reproduce the running API config hash exactly. A mismatch was observed on a hosted Compose v2.38.2 fixture. Do not change the VPS toolchain or skip that check. The checkout must
remain at that commit through recovery.

```bash
cd /opt/iranyaragh
git fetch -q origin main
OLD=f3a597785732b7f61d5759ac6807b5ef30d5642c
NEW=$(git rev-parse origin/main)
test "$(git rev-parse HEAD)" = "$NEW" || exit 1
recover() { scripts/deploy/legacy-recovery.sh "$1" "$OLD" "$NEW" iranyaragh; }
recover capture && recover check
```

Stop on any failure. Capture stores image IDs, a configuration fingerprint and
sidecar identities privately under infrastructure/docker/releases/recovery-*.
It creates local image tags and shares the operation lock with remote.sh.
A repeated capture refuses to replace the baseline. Keep that host-private
directory intact. Verify the pins and protect against pruning or retagging.

From the approved operator workstation, use the existing GitHub production
environment. Supply the same NEW and the matching numeric PUBLISH_RUN. Wait for
each operation to complete successfully before proceeding.

```bash
gh workflow run deploy.yml -R Hordekiller/Iraniyaragh --ref main -f operation=verify-backup -f sha="$OLD"
# Check the backup and its isolated restore, sidecars and free space again.
# Run recover check on the host before dispatching deploy.
gh workflow run deploy.yml -R Hordekiller/Iraniyaragh --ref main -f operation=deploy -f sha="$NEW" -f run_id="$PUBLISH_RUN"
```

The existing signed workflow remains the only forward path. It runs its own
backup, migration and health gates. It cannot automatically roll back this
legacy transition. Monitor throughout. After success run `recover verify` on
the host to compare the six running image IDs with the deployed digest override
and confirm sidecar continuity. Check HTTPS with normal certificate validation
at the public origin and with local SNI resolution. Expect 200 on /,
/nginx-health, /api/v1/health/ready, /robots.txt, /sitemap.xml and /admin/login. Expect /admin/ to redirect to /admin (301).
Confirm HTTP redirects to HTTPS and storefront assets and a product page load.
Check worker stability again after a grace period. Confirm one Bale poller,
unchanged ID/start/restart count and healthy heartbeat or polling progress,
no new conflict/auth errors or growing backlog using redacted diagnostics.
No test messages. A running container alone does not prove delivery.

## Failure

Wait for the workflow and remote process to stop. Verify actual containers and
migration state before acting. If no applications changed, check the baseline
and diagnose the original failure. For a partial or complete application
replacement with a verified unchanged schema and intact baseline, run on host:

```bash
recover restore && recover check
```

The restore uses the old Git topology, pinned local images, no dependencies,
builds, pulls, orphan removal, migrations or volume operations. It updates
IMAGE_TAG only after container checks. Repeat every public and Bale check
above before declaring recovery. Keep truthful historical deployment records.
If pins, sidecars, configuration or database state diverged, stop and escalate
for supervised reconciliation. Never force a database restore, discard new
orders, bypass a guard or run a second poller to make a check pass.
