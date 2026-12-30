# Scanner maintenance acceptance (#393, #468, #771)

Proposal for independent review. No production command is authorized by this document.
Main 75ad43ee and deployed source 26ec1d05 have identical staging Compose files.
Their Prisma histories differ. Never run application deployment, migration, backup
retention or application rollback to replace a scanner.

## Offline proof before a window

* In #771 the hosted offline-scanner-recovery job uses only the pinned images
  and Docker-created volumes. It stops 1.5.4 and makes two separately verified
  copies of its bundled databases for 1.5.5 and 1.5.4. All three use no network
  and no updater. The disposable job uses Docker init and signals ClamD before
  stopping the entrypoint's tail process. This does not prove graceful shutdown
  of the unmodified production container. Rehearse the actual supervisor and
  updater stop separately and reject forced shutdown before snapshotting.
  The browser job also runs the real API adapter against its
  private test fixture with the updater disabled. Neither proves a live refresh,
  an operational backup, or recovery of existing customer infrastructure.
  The full isolated staging workflow remains restricted to its original PR.
* Review the exact merged rehearsal tree with the four #771 pins. The probe alone
  on main tests 1.5.4. Confirm the 1.5.5-debian13-slim index digest
  `sha256:e5e9d956ed5e67841bb82c082f65ffd0057b15d70cbcf3a4524ce2f2ce8fd72e`,
  platform manifest and image ID against the trusted release record.
* Use [isolated staging](ISOLATED_STAGING_REHEARSAL.md) on a disposable runner.
  It validates the internal network, ports, image IDs, fresh project volumes,
  daemon health and disabled FreshClam. The API image probe sends clean bytes,
  the [EICAR test file](https://www.eicar.org/download-anti-malware-testfile/)
  and clean bytes through the compiled INSTREAM adapter. Require CLEAN, INFECTED,
  CLEAN in order. No upload endpoint or real file. Never send EICAR to production.
* Separately rehearse on an offline clone of a quiescent approved signatures-only
  snapshot. Preserve ownership, modes, metadata and updater state. Verify archive
  checksum and restored inventory before starting. Use distinct writable copies
  for the old engine baseline, candidate and independent old-engine recovery.
  Record original and loaded daily versions, exact image IDs, startup time,
  cgroup peak memory, OOM/restart counters, health and all three controls each time.
  Rehearse recovery back to the original volume name and Compose hash.
  A new empty volume test alone cannot establish this. Never clear cooldown state.
* With synthetic jobs prove global BullMQ pause/drain/resume of only
  `iranyaragh:product-media-processing`. Include waiting, active, delayed and
  newly arriving jobs. Compare identities, attempt counters and outcomes in the
  isolated fixture. Confirm other worker queues continue, no duplicate publication,
  no READY on unavailable or infected scans and fail-closed support/door uploads.
  Require reviewed tooling and a tested way to block synchronous upload ingress
  before maintenance. Pausing this queue cannot stop synchronous scans.

## Preconditions and stop conditions

1. Obtain owner window, independent operational review and recovery authority.
   Hold the existing exclusive infrastructure/docker/.operation.lock throughout.
   Check exact checkout, project, environment, signed application pins and old
   scanner digest, image ID, config hash, volume identity and mount. Run the
   unmodified release-topology.sh with the matching old base and release override.
   Record separately all container IDs, start times, restart counts, health,
   config hashes and mounts without environment values. Require stable API and
   other services. Retain both verified images locally and externally.
2. Apply release-space.sh to backup, Docker and containerd filesystems, plus
   signature and snapshot mounts. Maintain the configured floor (default 10 GiB)
   **after** reserving measured image, clone, update and restore workspace on
   each shared filesystem. Proposed additional window gates pending review:
   at least 10% free inodes after reservation, 256 MiB free swap, no swap-in/out,
   OOM or sustained full memory/I/O stalls over a 5-minute baseline. Keep
   MemAvailable above 512 MiB plus measured incremental peak at each phase.
   Before replacement startup require the greater of measured startup/reload
   peaks plus 512 MiB available after stopping the old engine, with each scanner
   peak below the 3 GiB limit. Require conservative estimates before stopping.
   Never overlap engines. Block on unknown measurements. Expand resources if
   needed. Never prune or reduce the floor.
3. Block new upload requests, record prior pause state, pause only the processing
   queue globally, verify zero active jobs and synchronous scans, and reconcile
   counts. Never stop the shared worker. Quiesce scanner and updater only.
   Make an offline recovery copy and independently verify restoration before
   any volume mutation. If unavailable, restore baseline service and abort.
4. Use reviewed scanner-only Compose input derived from the deployed base with
   exactly the image pin changed. Compare resolved configs privately, including
   project, networks, volume and optional panel. Require the same project and
   original named mount. Target only malware-scanner with no dependencies,
   no build, no pull, no orphan removal. Startup can run FreshClam automatically,
   so require separate refresh permission and cooldown clearance beforehand.
   Never run a second updater. Check clamdcheck.sh, image ID, mount, loaded DB,
   restart count, and stable health for five minutes. Run release-topology.sh
   against the approved new base and exact matching override. Compare every
   non-scanner identity to the original. The protected fingerprint intentionally
   changes once. Establish a new baseline only after those checks pass.
5. On drift, timeout, OOM, failed update, downgrade or failed validation keep
   uploads closed. Stop only the replacement. Use the retained original pin and
   original Compose hash. Restore the verified signatures snapshot only if
   needed under a rehearsed recovery plan preserving any newer cooldown.
   Never start an updater to evade a refusal. If safe recovery is uncertain,
   keep paused and escalate. Verify old topology and all other identities.
   Recovery to stale signatures is still a security incident. Do not resume
   unsafe uploads. Restore the previous queue state only on successful acceptance,
   reconcile backlog and verify clean synthetic processing. A future historical
   app rollback requires its matching scanner hash first and separate schema checks.

## Signature acceptance is separate

Use only the [official FreshClam route](https://docs.clamav.net/manual/Usage/SignatureManagement.html)
with the stock database.clamav.net mirror, valid DNS/time/TLS and vendor signature
checks. Verify effective configuration and updater ownership before access.
No custom mirror, proxy, unofficial files or forced retries. Allow one approved
scheduled cycle, respect 403/429 and any new cooldown. Require verified database
update, matching daemon-loaded version after non-concurrent reload, and
`scripts/deploy/check-clamav-freshness.sh 7` success. Verify the next scheduled
cycle and supervision independently (12 checks/day configured). Record only
versions, timestamps, status, resource peaks and aggregate counts. A PING,
current on-disk file or expired cooldown does not establish acceptance.
