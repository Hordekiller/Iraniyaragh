#!/usr/bin/env bash
# Called with a base-only compose function. Never select a dependency,
# mount the panel verifier, or let a moving tag choose a backup executable.
backup_identity() {
  local cid ref image
  cid=$(compose ps -q api) || return 1
  [[ $cid =~ ^[a-f0-9]{64}$ ]] || return 1
  ref=$(compose config --format json | jq -er '.services.api.image |
    select(type=="string" and length>0 and (test("[[:space:]]")|not))') || return 1
  image=$(docker image inspect -f '{{.Id}}' "$ref") || return 1
  [[ $image =~ ^sha256:[a-f0-9]{64}$ &&
     $(docker inspect -f '{{.Image}} {{.State.Running}} {{.State.Health.Status}}' "$cid") == "$image true healthy" ]] || return 1
  echo "$cid $image"
}
backup_api() {
  local image=$1
  shift
  [[ $image =~ ^sha256:[a-f0-9]{64}$ ]] || return 1
  compose -f - run --rm --no-deps --pull never -T "$@" <<< "services: {api: {image: '$image'}}"
}
