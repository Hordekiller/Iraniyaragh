#!/usr/bin/env bash
# Only file names, permissions and key shape are checked. No secret values or
# expanded Compose configuration are emitted or persisted by this preflight.
set -euo pipefail
[[ $# == 3 ]] || { echo 'Newsletter credential guard requires shared/private paths and Compose version.' >&2; exit 1; }
shared=$1
private=$2
version=$3
# Optional raw env_file is supported from Compose 2.30. Refuse unknown or
# unsupported versions before any service changes, even when the key is absent.
if [[ ! "$version" =~ ^v?([1-9][0-9]*)\.([0-9]+)\.([0-9]+)([-+][[:alnum:]._-]+)?$ ]] ||
   (( 10#${BASH_REMATCH[1]} < 2 || (10#${BASH_REMATCH[1]} == 2 && 10#${BASH_REMATCH[2]} < 30) )); then
  echo 'Newsletter credential isolation requires Docker Compose 2.30 or newer.' >&2; exit 1
fi
[[ -f "$shared" ]] || { echo 'Newsletter shared environment missing.' >&2; exit 1; }
# A historically blank key entry is harmless; refuse a nonempty value or
# unexpected syntax rather than treating it as a shared secret.
if ! awk '
  /^[[:space:]]*(export[[:space:]]+)?NEWSLETTER_SMS_API_KEY[[:space:]]*=/ {
    sub(/^[^=]*=/, ""); gsub(/^[[:space:]]+|[[:space:]]+$/, "");
    if ($0 != "" && $0 != "\"\"" && $0 != "\047\047") exit 1
  }
' "$shared"; then
  echo 'Newsletter API key must not be stored in the shared environment.' >&2; exit 1
fi
if [[ -e "$private" || -L "$private" ]]; then
  [[ -f "$private" && ! -L "$private" ]] || { echo 'Newsletter private environment must be a regular file.' >&2; exit 1; }
  mode=$(stat -c '%a' "$private")
  owner=$(stat -c '%u' "$private")
  [[ "$owner" == "$(id -u)" && ( "$mode" == 600 || "$mode" == 400 ) ]] || { echo 'Newsletter private environment permissions are unsafe.' >&2; exit 1; }
  # Only one dedicated key is permitted; do not allow unrelated settings to
  # override the vetted application configuration via the private env file.
  if ! awk '
    /^[[:space:]]*($|#)/ { next }
    /^NEWSLETTER_SMS_API_KEY=[^[:space:]]+$/ { count++; next }
    { bad=1 }
    END { if (bad || count != 1) exit 1 }
  ' "$private"; then
    echo 'Newsletter private environment must contain only its dedicated key.' >&2; exit 1
  fi
fi
