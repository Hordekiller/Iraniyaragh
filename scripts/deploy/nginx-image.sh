#!/usr/bin/env bash
# Use exactly the production base in both the TLS contract and browser suite.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
image=$(awk '$1 == "FROM" && $3 == "AS" && $4 == "runtime" {print $2}' "$root/infrastructure/docker/web.Dockerfile")
[[ "$image" =~ ^nginx:[0-9]+\.[0-9]+\.[0-9]+-alpine-slim@sha256:[0-9a-f]{64}$ ]] || {
  echo "Expected one pinned nginx runtime in web.Dockerfile" >&2
  exit 1
}
printf '%s\n' "$image"
