# Storefront stories and highlights

The homepage renders a small, horizontal RTL cover strip immediately below the hero. An empty or unavailable feed does not reserve layout space or interrupt catalog browsing. Videos are mounted only after an operator-published story is opened. They use native controls, no autoplay, and preload none. Photos advance after loading and six seconds of visible, unpaused playback with elapsed progress; hidden tabs and pause preserve elapsed time. Video progress follows native playback time.

## Operator workflow

Settings → Stories and highlights: create a disabled group, choose a processed cover, add up to eight slides, choose photo or video, enter accessible text, optionally link a specific product, category or blog path and set a publication window. No end time makes a highlight persistent. Reorder groups/slides, then explicitly enable and save. Save requires settings.manage and fresh staff MFA. Use the existing storefront image library for photos. Video uploads require catalog media access, fresh MFA, and HIGHLIGHT_VIDEO_ENABLED=true. Deletion of referenced assets is rejected by both the application and the database.

Video inputs: MP4 (H.264, yuv420p, optional AAC <=2 channels), 20 MiB or less, 30 seconds or less, up to 1920×1080 or 1080×1920 and 30 fps. No remote URL or external embed. Source upload uses existing quarantine and malware scanner; only generated, validated MP4 and JPEG poster are projected publicly. A dedicated HIGHLIGHT video scope cannot enter current product/blog/storefront image pickers. The existing media worker handles these jobs serially within the process; no additional container is required. Production defaults video disabled and empty. Published renditions inherit the existing anonymous read policy; disabling or scheduling a story controls homepage visibility, not secrecy of a URL already known. Only upload public-purpose content, never confidential or embargoed footage. A disabled video toggle prevents new upload/confirm and hides any public group containing video; stored configurations and ready media can still be managed.

The unit runner must provide ffmpeg and ffprobe. The API runtime image includes them, increasing size; actual image build, measured resource footprint and disk preflight are release gates. Do not claim that disabling video removes the image dependencies.

## Data and security

Two additive migrations create a singleton versioned configuration, idempotency commands and media references, and extend the existing scope check only for independently owned HIGHLIGHT video assets. Media references include the actual READY state under a composite foreign key, so a referenced asset cannot transition away from READY even during concurrent archival. Shared advisory lock coordinates publication, archive and orphan cleanup; exact expectedVersion and actor-scoped hashed key prevent stale or inconsistent retry writes. The public API includes only enabled in-window groups with complete ready renditions, small cover thumbnails, and validated internal CTA paths. Public responses are no-store; mutations are never publicly exposed.

## Release gates / rollback

Local source checkpoint is based on main 137282690b734dabd90e3ad06f6288592adf4100, independent from Shipping V2.
- Verify full migration chain on PostgreSQL, real HTTP auth and storage-backed upload/scanner/worker tests, browser mobile/desktop viewer and real video streaming including range requests. Verify the runtime bucket matches the backup bucket, then restore the story row, cover, poster, MP4 and checksums together in an isolated environment; test playback/206 after restore, and measure retained backup size.
- Run complete GitHub CI, Docker build, security scans and isolated staging; benchmark worker CPU/memory/disk and homepage Web Vitals.
- Confirm review and release readiness before main/VPS. Start with no groups and video flag false. Enable video only in accepted environment after successful end-to-end validation. No new service is installed on production as part of this local change.
- For an incident disable video flag and deactivate groups; preserve configuration, assets and evidence. Do not reverse the scope migration with HIGHLIGHT video rows present. A code rollback may leave the additive tables intact; restoring a schema requires tested backup/restore and an explicit compatible data plan rather than deleting assets or dropping rows.
