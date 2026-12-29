#!/usr/bin/env bash
# Source from deploy.sh. Never count proposed cleanup.
release_space() {
  local phase=$1 backups=$2 docker_root path available minimum
  minimum=${MIN_FREE_KIB:-10485760}
  [[ $minimum =~ ^[1-9][0-9]{0,14}$ ]] || return 1
  docker_root=$(docker info --format '{{.DockerRootDir}}') || return 1
  [[ $docker_root == /* && $docker_root != *[[:cntrl:]]* && -d $docker_root ]] || return 1
  local -a paths=("$backups" "$docker_root")
  # Docker's containerd image store may use a separate filesystem.
  if [[ -d /var/lib/containerd ]]; then paths+=(/var/lib/containerd); fi
  for path in "${paths[@]}"; do
    available=$(df -Pk -- "$path" | awk 'NR == 2 {print $4}') || return 1
    [[ $available =~ ^(0|[1-9][0-9]{0,17})$ ]] || return 1
    printf "%s storage check: %s KiB available, %s KiB required\n" "$phase" "$available" "$minimum" >&2
    (( available >= minimum )) || return 1
  done
}
