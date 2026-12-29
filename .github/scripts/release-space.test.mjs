import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("release storage checks every store and refuses unknown capacity", () => {
  execFileSync("bash", ["-c", `
    set -euo pipefail
    source scripts/deploy/release-space.sh
    docker() { echo /tmp; }
    df() { echo header; echo "dev 1 1 $free 1% path"; }
    free=10485760
    unset MIN_FREE_KIB
    release_space test / 2> /dev/null
    free=10485759
    if release_space test / 2> /dev/null; then exit 1; fi
    df() { echo header; if [[ $3 == /tmp ]]; then echo "dev 1 1 2 1% path"; else echo "dev 1 1 20000000 1% path"; fi; }
    if release_space test / 2> /dev/null; then exit 1; fi
    df() { return 1; }
    if release_space test / 2> /dev/null; then exit 1; fi
    docker() { return 1; }
    if release_space test / 2> /dev/null; then exit 1; fi
  `]);
});

test("deploy rechecks after backup and pull, before migration", () => {
  execFileSync("bash", ["-c", `
    set -eu
    file=scripts/deploy/deploy.sh
    bash -n "$file"
    awk '
      /^release_space preflight / {stage=1}
      /backup-postgres.sh/ && stage==1 {stage=2}
      /^release_space pre-pull / && stage==2 {stage=3}
      /application_release pull/ && stage==3 {stage=4}
      /^release_space pre-migrate / && stage==4 {stage=5}
      /application_release migrate/ && stage==5 {stage=6}
      END {exit stage != 6}
    ' "$file"
  `]);
});
