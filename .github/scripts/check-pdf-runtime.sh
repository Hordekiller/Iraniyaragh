#!/usr/bin/env bash
set -euo pipefail

sha=${GITHUB_SHA:?expected the built image revision}
[[ $sha =~ ^[a-f0-9]{40}$ ]]
image="iy-local/pdf-render-worker:$sha"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "$sha"

output=$(mktemp -d "${RUNNER_TEMP:?}/pdf-runtime.XXXXXX")
chmod 0777 "$output" # The fixture writes through the image's unprivileged UID.
# Existing browser CI uses this setting on disposable Ubuntu runners to allow
# the Chromium user namespace. The actual launch retains the worker profile.
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
timeout 30s docker run --rm --network none \
  --security-opt "seccomp=$PWD/infrastructure/docker/chromium-seccomp.json" \
  --mount "type=bind,src=$PWD/.github/scripts/pdf-runtime-fixture.cjs,dst=/fixture.cjs,readonly" \
  --mount "type=bind,src=$output,dst=/evidence" \
  "$image" node /fixture.cjs

node - "$output/invoice.pdf" <<'JS'
const assert = require('node:assert/strict');
const pdf = require('node:fs').readFileSync(process.argv[2]).toString('latin1');
assert.equal((pdf.match(/\/Type\s*\/Page\b/g) ?? []).length, 4, 'synthetic invoice page count changed');
JS
cat "$output/runtime.json"
