#!/usr/bin/env bash
# Report local Compose logging metadata without opening log files.
set -Eeuo pipefail
export LC_ALL=C

fail() { printf 'Runtime log preview unavailable: %s\n' "$1" >&2; exit 1; }
[[ $# -eq 1 && $1 =~ ^[a-z0-9][a-z0-9_-]{0,63}$ ]] || fail 'expected one Compose project name'
project=$1

[[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} ]] || fail 'an explicit Docker host or context is configured'
engine() { timeout 5s docker --context default "$@" 2>/dev/null; }
endpoint=$(engine context inspect default --format '{{.Endpoints.docker.Host}}') || fail 'Docker endpoint unavailable'
[[ $endpoint == unix:///* ]] || fail 'expected a local Docker Unix socket'
default_driver=$(engine info --format '{{.LoggingDriver}}') || fail 'daemon logging driver unavailable'
[[ $default_driver =~ ^[a-z0-9][a-z0-9_.-]{0,63}$ ]] || fail 'invalid daemon logging driver'

inventory() { engine ps --all --quiet --no-trunc --filter "label=com.docker.compose.project=$project" | sort; }
before=$(inventory) || fail 'container inventory unavailable'
[[ -n $before ]] || fail 'no containers matched the project'
mapfile -t containers <<< "$before"
(( ${#containers[@]} <= 64 )) || fail 'container inventory exceeds the preview bound'
for id in "${containers[@]}"; do [[ $id =~ ^[a-f0-9]{64}$ ]] || fail 'invalid container ID'; done

# Allowlist Docker's size and rotation fields. Other options can contain endpoints or credentials.
format='{"project":{{json (index .Config.Labels "com.docker.compose.project")}},"service":{{json (index .Config.Labels "com.docker.compose.service")}},"driver":{{json .HostConfig.LogConfig.Type}},"maxSize":{{json (index .HostConfig.LogConfig.Config "max-size")}},"maxFiles":{{json (index .HostConfig.LogConfig.Config "max-file")}},"compress":{{json (index .HostConfig.LogConfig.Config "compress")}}}'
report=$(engine container inspect --format "$format" "${containers[@]}" |
  jq -cse --arg project "$project" --arg driver "$default_driver" --argjson count "${#containers[@]}" '
    def name: type == "string" and test("^[a-z0-9][a-z0-9_.-]{0,63}$");
    def safe($pattern): if type == "string" and test($pattern) then . else null end;
    if length != $count or any(.[]; .project != $project or (.service | name | not) or (.driver | name | not))
    then error("incomplete or invalid inventory")
    else {
      project: $project,
      daemonDefaultDriver: $driver,
      retentionVerified: false,
      services: map({
        service, driver,
        reportedRotation: {
          maxSize: (.maxSize | safe("^(-1|[0-9]{1,12}[kKmMgG]?)$")),
          maxFiles: (.maxFiles | safe("^[0-9]{1,9}$")),
          compress: (.compress | safe("^(true|false)$"))
        }
      }) | sort_by(.service, .driver)
    } end
  ' 2>/dev/null) || fail 'cannot verify container logging metadata'
[[ $(inventory) == "$before" ]] || fail 'container inventory changed during capture'
printf '%s\n' "$report"
