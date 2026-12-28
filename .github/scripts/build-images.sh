#!/usr/bin/env bash
set -Eeuo pipefail
mkdir bundle
scan_failed=0
build() {
  local name=$1 file=$2
  shift 2
  local tag="iy-local/$name:$GITHUB_SHA"
  docker buildx build --platform linux/amd64 --load --provenance=false \
    --label "org.opencontainers.image.revision=$GITHUB_SHA" \
    --label "org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY" \
    -f "infrastructure/docker/$file.Dockerfile" -t "$tag" "$@" .
  "$RUNNER_TEMP/trivy" image --image-src docker --format cyclonedx --output "bundle/$name.cdx.json" "$tag"
  # Complete the other API target even if this scan fails. Never package a
  # failed scan or allow any failed target to pass the job.
  if ! "$RUNNER_TEMP/trivy" image --image-src docker --scanners vuln --severity HIGH,CRITICAL --exit-code 1 "$tag"; then
    echo "::error::Trivy failed for $name"
    scan_failed=1
    return
  fi
  if [[ "$name" == pdf-render-worker ]]; then
    bash .github/scripts/check-pdf-runtime.sh
  fi
  if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
    return
  fi
  docker save "$tag" | gzip -1 > "bundle/$name.tar.gz"
  (cd bundle && sha256sum "$name.tar.gz" "$name.cdx.json" > "$name.sha256")
}

case "$GROUP" in
  api)
    # One builder retains the common compile stage without a PR cache.
    build api api --target runtime
    build api-migrate api --target migrate ;;
  admin)
    build admin admin --build-arg "NEXT_PUBLIC_API_BASE_URL=$STAGING_API_BASE_URL" \
      --build-arg "NEXT_PUBLIC_MEDIA_ORIGIN=$STAGING_MEDIA_ORIGIN" \
      --build-arg "NEXT_PUBLIC_BASE_PATH=$ADMIN_BASE_PATH" ;;
  storefront)
    build storefront storefront --build-arg NEXT_PUBLIC_SITE_PHONE --build-arg NEXT_PUBLIC_SITE_MOBILE \
      --build-arg NEXT_PUBLIC_SITE_ADDRESS --build-arg NEXT_PUBLIC_SITE_POSTAL_CODE \
      --build-arg NEXT_PUBLIC_SITE_EMAIL --build-arg NEXT_PUBLIC_INSTAGRAM_HANDLE ;;
  pdf-render-worker) build pdf-render-worker pdf ;;
  web) build web web ;;
  *) exit 2 ;;
esac
exit "$scan_failed"
