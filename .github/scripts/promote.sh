#!/usr/bin/env bash
set -Eeuo pipefail
registry="ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/iranyaragh"
identity="https://github.com/$GITHUB_REPOSITORY/.github/workflows/publish-images.yml@refs/heads/main"
cosign="$RUNNER_TEMP/cosign"
verify=(--certificate-identity "$identity" --certificate-oidc-issuer https://token.actions.githubusercontent.com)
images=(admin api api-migrate pdf-render-worker storefront web)
mkdir release
: > digests
check() { node .github/scripts/release-eligibility.mjs </dev/null; }
# Read the top-level digest for both single manifests and indexes.
digest() {
  docker buildx imagetools inspect "$1" </dev/null |
    awk '$1 == "Digest:" && !seen { print $2; seen=1 } END { if (!seen) exit 1 }'
}

for image in "${images[@]}"; do
  (cd bundle && sha256sum -c "$image.sha256")
  docker load -i "bundle/$image.tar.gz"
  tag="iy-local/$image:$GITHUB_SHA"
  test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$tag")" = "$GITHUB_SHA"
  cp "bundle/$image.cdx.json" release/
done
check
for image in "${images[@]}"; do
  staging="$registry/$image:candidate-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  docker tag "iy-local/$image:$GITHUB_SHA" "$staging"
  docker push "$staging"
  hash=$(digest "$staging")
  [[ "$hash" =~ ^sha256:[a-f0-9]{64}$ ]]
  ref="$registry/$image@$hash"
  "$cosign" sign --yes "$ref"
  "$cosign" verify "${verify[@]}" "$ref" >/dev/null
  echo "$image $hash" >> digests
done
node .github/scripts/release-manifest.mjs

# GHCR has no multi-tag transaction. Only the signed set is deployable.
while read -r image hash; do
  ref="$registry/$image:$GITHUB_SHA"
  if current=$(digest "$ref" 2>inspect.err); then
    test "$current" = "$hash"
  else
    grep -Eiq 'manifest unknown|not found|404' inspect.err || { cat inspect.err >&2; exit 1; }
  fi
done < digests
while read -r image hash; do
  check
  ref="$registry/$image:$GITHUB_SHA"
  docker buildx imagetools create --prefer-index=false -t "$ref" "$registry/$image@$hash" </dev/null
  test "$(digest "$ref")" = "$hash"
done < digests
check
(cd release && sha256sum manifest.json *.cdx.json > SHA256SUMS)
"$cosign" sign-blob --yes --bundle release/signature.json release/SHA256SUMS
"$cosign" verify-blob "${verify[@]}" --bundle release/signature.json release/SHA256SUMS
check
{
  echo "### Signed release $GITHUB_SHA"
  echo '~~~'
  cat digests
  echo '~~~'
} >> "$GITHUB_STEP_SUMMARY"
