#!/usr/bin/env bash
set -euo pipefail
cd "${RUNNER_TEMP:?}"
case "$1" in
  zizmor)
    asset=zizmorcore/zizmor/releases/download/v1.33.1/zizmor-x86_64-unknown-linux-gnu.tar.gz
    digest=3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43 ;;
  actionlint)
    asset=rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz
    digest=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 ;;
  gitleaks)
    asset=gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
    digest=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  trivy)
    asset=aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz
    digest=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6 ;;
  cosign)
    asset=sigstore/cosign/releases/download/v3.1.7/cosign-linux-amd64
    digest=51c91de4d1a42872db0067b48518175e8cb08f6c1d53c21bdc8cb1c552f53afe ;;
  *) exit 2 ;;
esac
curl --proto '=https' --proto-redir '=https' --retry 4 -fsSL "https://github.com/$asset" -o "$1.download"
echo "$digest  $1.download" | sha256sum -c -
if [[ "$1" == cosign ]]; then
  install -m 755 "$1.download" cosign
else
  tar xzf "$1.download" "$1"
fi
