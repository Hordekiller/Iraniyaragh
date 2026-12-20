# Release storage and backup retention

Run on the trusted Linux deployment host from a reviewed checkout, as the backup owner.
Keep the operation and backup directories private, with trusted parents, no concurrent
manual writes, mounts, restore readers or other maintenance. Stop if any are in use.
The retention utility requires Python 3.9+, procfs fdinfo and local flock semantics.
It takes the existing operation lock then the backup lock without waiting. Use the
same absolute BACKUP_DIR and BACKUP_RETENTION_DAYS for both calls (default 14 days).
The default root is infrastructure/docker/backups. Do not point it at other archives.

1. Before each release and after each successful backup run
   `python3 -I scripts/deploy/backup-retention.py`. This only takes locks and reports.
   Inspect the eligible timestamps and allocated bytes. Verify any legal holds,
   off-host copies and recovery requirements independently. Numbers are estimates,
   never credit them to free space before deletion. Reports include no object keys.
2. Only with explicit operator approval, run
   `python3 -I scripts/deploy/backup-retention.py --apply REPORT_SHA256`
   using the current report digest. This is irreversible. A changed plan requires
   another review. Re-run the report and check actual free space afterward.
3. Keep at least two sealed pairs even after a long gap. An older pair must also
   exceed the configured age by a full day (matching the former find rounding).
   A seal is published after the existing isolated database and media restore.
   Empty legacy markers never authorize deletion or count toward that minimum.
   Leave legacy/manual archives for separate review. A broken or interrupted
   recognized pair blocks apply. Investigate it separately and create a new
   verified backup if necessary. Never synthesize a marker. Partial removal
   invalidates the marker first and may leave files for manual recovery.
   Seals detect corruption and do not authenticate a compromised host.

## Capacity before deployment

The 10 GiB default MIN_FREE_KIB floor is checked independently on backup storage,
the local Docker root and /var/lib/containerd when present. Checks run before
capture, isolated restore and candidate pulls. Keep the existing release gates.
This floor is not a prediction of image sizes. Before starting, group storage
by actual filesystem (findmnt, df -Pk and df -Pi), including custom containerd
paths, restore volumes, writable layers and the checkout. Verify the Docker
daemon is local. For each filesystem reserve the full new backup plus the larger
of isolated restore peak (database, WAL, media, temporary layers) and candidate
peak (compressed layers plus unpacked layers and migration workspace), plus
growth and safety margin. Include any missing verifier images. Require enough
remaining space after capture for the configured floor. Raise the floor when
needed. Stop on unknown sizes, inadequate space or inodes. Keep running and
rollback images pinned. No Docker prune, log removal or volume deletion.

No automated cleanup is scheduled. Retention replaces the old automatic deletion
inside backup-postgres.sh. Review reports regularly even without a release.
The signed workflow, production approvals and SSH admission are unchanged.
