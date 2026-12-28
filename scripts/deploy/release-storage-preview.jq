def ids_for($refs):
  [$images[] | select(any((.refs // [])[]; IN($refs[]))) | .id] | unique;
def refs_for($sha):
  [$releases[] | select(.release == $sha) | .refs[]] | unique;
def roles:
  ["api", "media-worker", "web", "storefront", "admin", "pdf-render-worker", "postgres", "redis", "object-store", "malware-scanner"];
def safe_image_id: type == "string" and test("^sha256:[a-f0-9]{64}$");

if (all($images[]; (.id | safe_image_id) and (.logicalBytes | type == "number" and . >= 0)) and
    all($containers[]; (.image | safe_image_id) and IN(.image; $images[].id)))
then . else error("incomplete image inventory") end |
refs_for($current) as $currentRefs |
refs_for($rollback) as $rollbackRefs |
refs_for($historical) as $history |
[$releases[] | select(.release != $historical) | .refs[]] | unique as $retainedRefs |
ids_for($retainedRefs) as $retainedIds |
[$containers[].image] | unique as $usedIds |
[$containers[] | select(.project == $project)] as $stack |
[roles[] as $role |
  [$stack[] | select(.role == $role)] as $matches |
  if ($matches | length) != 1 then $role
  elif ($matches[0].state != "running" or
        (IN($role; "api", "web", "storefront", "admin", "postgres", "redis", "object-store", "malware-scanner") and
         $matches[0].health != "healthy"))
  then $role else empty end] as $unhealthy |
[$currentRefs[] as $ref | select((ids_for([$ref]) | length) != 1) | $ref] as $currentMissing |
[$rollbackRefs[] as $ref | select((ids_for([$ref]) | length) != 1) | $ref] as $rollbackMissing |
([$releases[] | select(.release == $current) | .refs][0]) as $currentPins |
[$currentPins | to_entries[] | select(IN(.key; roles[])) | . as $pin |
  select([$stack[] | select(.role == $pin.key) | .image] != ids_for([$pin.value])) | .key] as $runningMismatches |
([
    if ($unhealthy | length) > 0 then {reason:"missing-or-unhealthy-services", roles:$unhealthy} else empty end,
    if ($currentMissing | length) > 0 or ($runningMismatches | length) > 0
    then {reason:"current-release-unproven", roles:$runningMismatches} else empty end,
    if ($rollbackMissing | length) > 0 then {reason:"rollback-images-incomplete"} else empty end
  ]) as $blockers |
{
  mode: "report-only",
  current: $current,
  rollback: $rollback,
  historical: $historical,
  storage: {dockerFreeKiB: $dockerFreeKiB, backupFreeKiB: $backupFreeKiB, deployFloorKiB: 10485760},
  protected: {
    currentMissing: $currentMissing,
    rollbackMissing: $rollbackMissing,
    usedImages: ($usedIds | length),
    retainedPinnedImages: ($retainedIds | length),
    baleWorkerImages: [$stack[] | select(.role == "bale-support-worker") | .image]
  },
  blockers: $blockers,
  historicalImages: [
    $history[] as $ref |
    [$images[] | select(any((.refs // [])[]; . == $ref))] as $installed |
    if ($installed | length) == 0 then {ref:$ref, status:"absent"}
    elif ($installed | length) != 1 then {ref:$ref, status:"ambiguous"}
    else $installed[0] as $image |
      {ref:$ref, id:$image.id, logicalBytes:$image.logicalBytes, reclaimableBytes:null,
       status:
        if IN($image.id; $usedIds[]) then "in-use"
        elif IN($image.id; $retainedIds[]) then "retained-release"
        elif any(($image.refs // [])[]; IN(.; $history[]) | not) then "other-digest-reference"
        elif any(($image.tags // [])[]; . as $tag |
          all(($image.refs // [])[]; ((split("@")[0] + ":" + $historical) != $tag)))
        then "other-tag-reference"
        elif ($blockers | length) > 0 then "blocked-by-incomplete-inventory"
        else "requires-off-host-proof-and-fresh-host-checks" end}
    end
  ]
}
