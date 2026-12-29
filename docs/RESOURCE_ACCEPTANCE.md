# Resource and storage acceptance

This work tracks operational diagnostics under [#136](https://github.com/Hordekiller/Iraniyaragh/issues/136), frontend budgets under [#123](https://github.com/Hordekiller/Iraniyaragh/issues/123) and [#705](https://github.com/Hordekiller/Iraniyaragh/issues/705), and exact release evidence under [#614](https://github.com/Hordekiller/Iraniyaragh/issues/614). Shipping behavior and quote acceptance remain under [#663](https://github.com/Hordekiller/Iraniyaragh/issues/663).

The current source baseline for this review is `26ec1d0544606e68fc8c666ddaa857dfbffd2059`. Source, signed release artifacts and the currently running production release are separate evidence. Production capacity, service utilization and restore headroom must be measured again under an approved, stable operating window. The staging Compose file sets a scanner memory limit of 3 GiB. It does not establish the scanner's working set or peak.

## P0 · Preview storage without changing Docker state

After the host is stable and the operator has confirmed the existing rollback target, use this command from a checkout that includes the preview script:

```bash
./scripts/deploy/release-storage-preview.sh \
  "$DEPLOYMENT_CHECKOUT" "$ROLLBACK_SHA" "$HISTORICAL_SHA"
```

The first argument is the absolute path of the running deployment checkout. The other arguments are different full SHAs with deployed markers. The tool shares the existing operation lock for the duration of the inventory. It takes bounded Docker metadata reads and `df` measurements of Docker storage and the default backup mount. It returns only the recorded release identity, exact approved-registry image references, container ownership by image ID, expected service health, and mount space. It does not load the env file, walk filesystem trees, read logs, contact a registry or start containers.

The inventory protects all container images, including stopped containers and the Bale worker, plus all recorded deployed releases other than the single historical release selected for review. A missing rollback image, a mismatch between current pins and running image identity, or a missing or unhealthy service appears as a blocker. A preview result with no blockers is an input to operator review. Validate the effective Compose topology and paired Bale overlay separately using the existing release controls.

`logicalBytes` is Docker's logical size. It may count content shared with other images. `reclaimableBytes` remains unknown because this preview does not enumerate filesystem snapshots or assign shared layers to images. Compressed registry transfer, unpacked layers, container writable storage, filesystem blocks and volumes require separate measurements.

Before considering an image that still requires off-host proof:

1. Verify the historical immutable SHA and each exact digest against the signed release artifact and registry. Verify access to the required blobs. Keep an independently recoverable off-host archive with a checksum and a documented readback. Keep an incomplete or unsigned historical image until its approved recovery evidence is available.
2. Confirm that every current and rollback digest is present, together with the matching configuration and reviewed Bale overlay. Protect databases, volumes, media, configurations and audit logs. A Docker aggregate marked reclaimable does not override these protections.
3. During a separately approved operation, repeat the preview under the release lock and recheck exact image identity and container references immediately before any action. Work one item at a time. Compare filesystem capacity and readiness after each item. Stop if identity, the rollback set or host health changes. This preview contains no action to remove data.

### Backups, recovery and capacity

The release script requires at least 10 GiB available by default before backup or pull. The isolated restore verifier also requires space for the backed-up media on Docker storage. Measure headroom for volume snapshots, WAL, the restored pair and candidate image pulls in staged recovery with representative data. Do not lower either existing capacity check.

The current backup flow captures a PostgreSQL dump and media manifest, writes the dump checksum, restores in isolation and only then creates a verified marker. Its default retention is 14 days with the last two marked verified sets retained. Keep those defaults. A one-time operator retention decision is separate from the backup policy.

Before an approved release, make a fresh pair for the actual live schema. Preserve the complete pair and the necessary configuration in a private, encrypted off-host destination with an access and retention policy. Check the dump and archive checksums, verify the object manifest and restore into isolated PostgreSQL and media storage. Compare migration names and checksums, demonstrate object readback, and rehearse recovery with the retained immutable release and Bale overlay. Retry and interruption tests must demonstrate that a partial backup, restore or migration leaves the verified recovery point usable. Incremental backup schemes require a proven consistency model before any replacement of the paired backup flow.

### Logging and alerts

The staging Compose source does not set a project-wide Docker logging driver or rotation cap. Read the effective driver and its policy in a stable, approved window. Classify Docker diagnostics, system journal entries and durable audit and business records before proposing any cap. A starting observation target is 10 MB and three files for appropriate application diagnostics, subject to an approved retention and recovery policy. A log change needs staged rotation, recovery and redaction tests.

Capture free blocks and inodes, growth over time, and sustained I/O pressure alongside service health. Disk warning levels at 70% and 85% are proposals. Verify alert ownership, noise, and storage headroom before rolling out monitoring. Reuse an existing collector where feasible.

## P1 · Evidence required before changing service or storefront behavior

| Surface | Required evidence |
| --- | --- |
| PDF worker | Same-platform compressed size and host layer accounting before and after. Retain Chromium sandbox, non-root execution, isolation, pinned inputs, fonts and native dependencies until tests establish equivalence. Verify Persian RTL golden invoices, actual codes and logos, page layout, timeout, reaping, concurrency and dependency scanning. |
| Scanner and workers | Measure peak memory and I/O, signature age and update effects. Verify fail-closed scanning. Prove ownership of temporary artifacts before any retention change. |
| PostgreSQL and Redis | Measure connection and queue pressure, vacuum, WAL and temp usage, persistence and observed eviction. Preserve financial writes, locks, queues and recovery semantics while testing changes in isolation. |
| Storefront | Trace the homepage and representative catalog pages before proposing caching. Measure mobile and desktop TTFB, LCP, CLS, lab blocking time, JS, image bytes and duplicate requests. Treat field INP and CWV separately. Verify public freshness and invalidation, canonical and structured data, checkout, consent, Android and Torob. Personal requests remain uncached. |
| Support | Reproduce the navigation or refresh failure and separate launcher rendering from gated chat availability. Verify slow and failed responses, stale and out-of-order responses, keyboard use, navigation, open panels and existing contact fallback. Preserve OTP, authorization and Bale continuity. |

## P2 · Release evidence

Record image and bundle budgets per platform and exact SHA before adding enforcement. Keep existing CI, signed publication and recovery gates. Compare one scoped change at a time with reproducible fixtures and hosted CI. For each proposed production rollout, record the measured baseline, evidence after the change, remaining unknowns and a compatible rollback procedure.
