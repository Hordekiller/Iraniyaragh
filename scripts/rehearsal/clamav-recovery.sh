#!/usr/bin/env bash
# Disposable hosted runner only. No Compose project, existing volumes or host paths.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == Hordekiller/Iraniyaragh && ${GITHUB_REF:-} == refs/pull/771/merge ]]
[[ -z ${DOCKER_HOST:-} && -z ${DOCKER_CONTEXT:-} && $(docker context show) == default &&
   $(docker context inspect default --format '{{.Endpoints.docker.Host}}') == unix:///var/run/docker.sock ]]
old=clamav/clamav:1.5.4-debian13-slim@sha256:9bb8712a50f0e75166e936c452cd82dd5e5be0b85586598930b5bbb84a99a578
new=$(awk '/^  malware-scanner:$/ {getline; print $2}' infrastructure/docker/compose.staging.yml)
[[ $new == clamav/clamav:1.5.5-debian13-slim@sha256:e5e9d956ed5e67841bb82c082f65ffd0057b15d70cbcf3a4524ce2f2ce8fd72e ]]
for image in "$old" "$new"; do docker pull "$image"; done

# Anonymous, Docker-generated names. The snapshot is never mounted writable again.
snapshot=$(docker volume create)
[[ $snapshot =~ ^[a-f0-9]{64}$ ]]
baseline_db=
exercise() {
  local image=$1 volume=$2 version=$3 id loaded
  id=$(docker run -d --init --pull never --network none --memory 3g \
    --mount "type=volume,src=$volume,dst=/var/lib/clamav" \
    -e CLAMAV_NO_FRESHCLAMD=true -e CLAMD_CONF_ConcurrentDatabaseReload=no \
    -e CLAMD_CONF_MaxThreads=2 -e CLAMD_CONF_MaxQueue=4 -e CLAMD_CONF_StreamMaxLength=20M "$image")
  [[ $(docker inspect -f '{{.Image}}' "$id") == "$(docker image inspect -f '{{.Id}}' "$image")" ]]
  [[ $(docker inspect -f '{{.HostConfig.NetworkMode}}' "$id") == none ]]
  for _ in {1..90}; do
    if docker exec "$id" clamdcheck.sh >/dev/null 2>&1; then break; fi
    [[ $(docker inspect -f '{{.State.Running}}' "$id") == true ]]
    sleep 2
  done
  docker exec "$id" clamdcheck.sh
  loaded=$(docker exec "$id" clamdscan --version)
  [[ $loaded == "ClamAV $version/"* && ${loaded#*/} =~ ^[0-9]+/ ]]
  echo "$loaded"
  if [[ -z $baseline_db ]]; then baseline_db=${loaded#*/}; fi
  [[ ${loaded#*/} == "$baseline_db" ]]
  node --input-type=module - "$id" <<'JS'
import { spawnSync } from 'node:child_process';
import { checkScanner } from './scripts/rehearsal/clamav-probe.mjs';
await checkScanner(bytes => {
  const result = spawnSync('docker', ['exec', '-i', process.argv[2], 'clamdscan', '--stream', '--no-summary', '-'],
    { input: bytes, encoding: 'utf8', timeout: 20000 });
  if (result.status === 0 && /^(stream|stdin): OK$/.test(result.stdout.trim())) return 'CLEAN';
  if (result.status === 1 && /^(stream|stdin): [^\r\n]+ FOUND$/.test(result.stdout.trim())) return 'INFECTED';
  return 'UNAVAILABLE';
});
JS
  [[ $(docker inspect -f '{{.RestartCount}} {{.State.OOMKilled}} {{.State.Running}}' "$id") == '0 false true' ]]
  echo "Offline $version clean / EICAR / clean passed"
  # The stock entrypoint backgrounds clamd then execs tail. Quiesce the only
  # daemon explicitly before stopping the init-supervised tail in this fixture.
  docker exec "$id" sh -ec '
    pid=
    for file in /proc/[0-9]*/comm; do
      [ "$(cat "$file" 2>/dev/null)" = clamd ] || continue
      test -z "$pid"
      pid=${file%/comm}
      pid=${pid##*/}
    done
    test -n "$pid"
    kill -TERM "$pid"
    for i in $(seq 1 30); do
      if [ ! -e "/proc/$pid/status" ] || grep -q "^State:.*Z" "/proc/$pid/status"; then exit 0; fi
      sleep 1
    done
    exit 1'
  docker stop -t 60 "$id" >/dev/null
  [[ $(docker inspect -f '{{.State.ExitCode}}' "$id") != 137 ]]
  echo "Offline $version quiesced and stopped without forced kill"
}
exercise "$old" "$snapshot" 1.5.4
for version in 1.5.5 1.5.4; do
  clone=$(docker volume create)
  [[ $clone =~ ^[a-f0-9]{64}$ && $clone != "$snapshot" ]]
  docker run --pull never --network none --entrypoint /bin/sh \
    --mount "type=volume,src=$snapshot,dst=/var/lib/clamav,readonly" \
    --mount "type=volume,src=$clone,dst=/copy,volume-nocopy" "$old" -ec '
      cd /var/lib/clamav
      cp -a . /copy/
      find . -type f -exec sha256sum {} + > /tmp/sums
      test -s /tmp/sums
      cd /copy
      sha256sum --quiet -c /tmp/sums'
  image=$old
  if [[ $version == 1.5.5 ]]; then image=$new; fi
  exercise "$image" "$clone" "$version"
done
