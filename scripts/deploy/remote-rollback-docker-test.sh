#!/usr/bin/env bash
# Only sourced inside the ephemeral hosted release fixture. All containers,
# metadata, repository, database and mounts belong to that fixture.
: "${project:?}" "${dir:?}" "${new:?}" "${next:?}" "${envfile:?}" "${root:?}" "${baseline:?}" "${settings:?}"
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   $PWD == /opt/iranyaragh && $project == iranyaragh &&
   $(git remote get-url origin) == . && $(docker compose version --short) == *5.5.1 &&
   $(docker network inspect iranyaragh_default -f '{{.Internal}}') == true ]] || exit 1
[[ -f $dir/releases/$new.yml.deployed && -f $dir/releases/$next.yml.deployed ]]
! grep -Eq '^SUPPORT_CHAT_(BALE_PANEL_|PROD_SECRET_HOST_FILE)' "$envfile" || exit 1
previous_api=$(id api)
before=$(sudo find "$dir/backups" -name '*.verified' | wc -l)
reject_role() {
  if remote rollback "$new" - > "$root/rejected" 2>&1; then exit 1; fi
  grep -qx 'Unverified Bale role inputs' "$root/rejected"
  [[ $(id api) == "$previous_api" && $(protected_state) == "$baseline" &&
     $(sudo find "$dir/backups" -name '*.verified' | wc -l) == "$before" ]]
}
# The mount still exists inside the process. Only the fixture source
# metadata is changed. Both failures must precede backup or application work.
mv "$root/panel.json" "$root/held"
reject_role
mv "$root/held" "$root/panel.json"
sudo chmod 0640 "$root/worker.json"
reject_role
sudo chmod 0600 "$root/worker.json"
echo 'PASS remote rollback refused missing panel and mismatched worker metadata before backup'
remote rollback "$new" -
[[ $(sudo sed -n 's/^IMAGE_TAG=//p' "$envfile") == "$new" &&
   $(sudo find "$dir/backups" -name '*.verified' | wc -l) == "$((before+1))" &&
   $(id api) != "$previous_api" && $(protected_state) == "$baseline" &&
   $(integration) == "$settings" ]]
docker inspect -f '{{json .Config.Env}}' "$(id api)" |
  jq -e 'all(.[]; test("^SUPPORT_CHAT_(PROD_|BALE_(POLLING|PAID_ORDERS))")|not)' >/dev/null
echo 'PASS remote rollback retained panel, isolated worker flags, healthy API and protected identities'
